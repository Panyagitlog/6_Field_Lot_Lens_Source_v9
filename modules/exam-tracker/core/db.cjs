'use strict';
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { nameKey } = require('./text.cjs');

const SHOT = ['sha', 'ext', 'orig_name', 'sender', 'grp', 'state', 'error', 'submitted', 'name', 'subject', 'date', 'time'];
const MARKS = ['manual', 'manual_note', 'manual_by', 'manual_at', 'call_status', 'call_note', 'call_by', 'call_at'];
const FACTS = ['sr', 'usn', 'enrol', 'name', 'course', 'phone', 'company'];

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;
  CREATE TABLE IF NOT EXISTS students(id INTEGER PRIMARY KEY, year INTEGER, sheet TEXT, file TEXT, sr TEXT, usn TEXT, enrol TEXT, name TEXT, course TEXT, phone TEXT, company TEXT);
  CREATE INDEX IF NOT EXISTS st_usn ON students(usn);
  CREATE TABLE IF NOT EXISTS exams(id INTEGER PRIMARY KEY, name TEXT NOT NULL, date TEXT NOT NULL, list_name TEXT, check_subject INTEGER DEFAULT 1, created TEXT DEFAULT (datetime('now')));
  CREATE TABLE IF NOT EXISTS roster(id INTEGER PRIMARY KEY, exam_id INTEGER REFERENCES exams(id) ON DELETE CASCADE, sr TEXT, usn TEXT, enrol TEXT, name TEXT, course TEXT, phone TEXT, company TEXT);
  CREATE TABLE IF NOT EXISTS shots(id INTEGER PRIMARY KEY, exam_id INTEGER REFERENCES exams(id) ON DELETE CASCADE, sha TEXT, ext TEXT, orig_name TEXT, sender TEXT, state TEXT DEFAULT 'pending', error TEXT, submitted INTEGER, name TEXT, subject TEXT, date TEXT, time TEXT, decision TEXT, decision_roster INTEGER, UNIQUE(exam_id, sha, orig_name));`);
  db.exec('CREATE TABLE IF NOT EXISTS groups(exam_id INTEGER REFERENCES exams(id) ON DELETE CASCADE, name TEXT, PRIMARY KEY(exam_id,name))');
  if (!db.prepare('PRAGMA table_info(shots)').all().some((c) => c.name === 'grp')) db.exec(`ALTER TABLE shots ADD COLUMN grp TEXT DEFAULT ''`);
  if (!db.prepare('PRAGMA table_info(students)').all().some((c) => c.name === 'extra')) db.exec('ALTER TABLE students ADD COLUMN extra TEXT');
  // Columns added in version 1.2
  const add = (t, list) => { const have = new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name)); for (const c of list) if (!have.has(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} TEXT DEFAULT ''`); };
  add('exams', ['uid', 'start_time', 'end_time']);
  add('roster', MARKS);
  add('shots', ['decided_at']);
  for (const e of db.prepare(`SELECT id FROM exams WHERE coalesce(uid,'')=''`).all()) db.prepare('UPDATE exams SET uid=? WHERE id=?').run(randomUUID(), e.id);
  db.exec('CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT)');
  const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const q = (s) => db.prepare(s);
  const plain = (l) => l.map((x) => ({ ...x }));
  const master = () => plain(q(`SELECT * FROM students WHERE usn!='' ORDER BY year DESC, id`).all());

  /** Fill blanks in an uploaded list from the student database. */
  function enrich(rows) {
    const by = { usn: new Map(), enrol: new Map(), name: new Map() };
    for (const s of master()) {
      for (const k of ['usn', 'enrol']) if (s[k]) by[k].set(s[k], [...(by[k].get(s[k]) || []), s]);
      const n = nameKey(s.name); if (!by.name.has(n)) by.name.set(n, new Map()); by.name.get(n).set(s.usn, s);
    }
    return rows.map((r) => {
      const n = by.name.get(nameKey(r.name));
      const hits = by.usn.get(r.usn) || (!r.usn && by.enrol.get(r.enrol)) || (!r.usn && !r.enrol && n?.size === 1 && [...n.values()]) || [];
      const o = { ...r };
      for (const h of hits) for (const k of ['usn', 'enrol', 'phone', 'company']) o[k] ||= h[k];
      if (!o.course) o.course = hits.find((h) => h.course)?.course || '';
      return o;
    });
  }
  return {
    raw: db, tx, master, enrich,
    addStudents: (file, year, sheets) => tx(() => {
      q('DELETE FROM students WHERE file=?').run(file);
      const ins = q('INSERT INTO students(year,sheet,file,sr,usn,enrol,name,course,phone,company,extra) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
      for (const s of sheets) for (const r of s.rows) ins.run(year, s.sheet, file, r.sr, r.usn, r.enrol, r.name, r.course, r.phone, r.company, JSON.stringify(r.extra || []));
    }),
    batches: () => plain(q('SELECT file, year, sheet, count(*) n FROM students GROUP BY file, sheet ORDER BY year, min(id)').all()),
    batch: (file, sheet) => plain(q('SELECT sr,usn,enrol,name,course,phone,company FROM students WHERE file=? AND sheet=? ORDER BY id').all(file, sheet)),
    studentCount: () => q(`SELECT count(DISTINCT usn) n FROM students WHERE usn!=''`).get().n,
    clearStudents: () => q('DELETE FROM students').run(),
    exams: () => plain(q('SELECT e.*, (SELECT count(*) FROM roster r WHERE r.exam_id=e.id) listed, (SELECT count(*) FROM shots s WHERE s.exam_id=e.id) shots FROM exams e ORDER BY date DESC, id DESC').all()),
    exam: (id) => { const e = q('SELECT * FROM exams WHERE id=?').get(id); return e && { ...e }; },
    _insertExam: (e, rows) => {
      const id = Number(q('INSERT INTO exams(name,date,list_name,check_subject,uid,start_time,end_time) VALUES(?,?,?,?,?,?,?)').run(e.name, e.date, e.list_name, e.check_subject ? 1 : 0, e.uid || randomUUID(), e.start_time || '', e.end_time || '').lastInsertRowid);
      const ins = q('INSERT INTO roster(exam_id,sr,usn,enrol,name,course,phone,company) VALUES(?,?,?,?,?,?,?,?)');
      for (const r of rows) ins.run(id, r.sr, r.usn, r.enrol, r.name, r.course, r.phone, r.company);
      return id;
    },
    addExam(e, rows) { return tx(() => this._insertExam(e, rows)); },
    deleteExam: (id) => q('DELETE FROM exams WHERE id=?').run(id),
    roster: (id) => plain(q('SELECT * FROM roster WHERE exam_id=? ORDER BY id').all(id)),
    shots: (id) => plain(q('SELECT * FROM shots WHERE exam_id=? ORDER BY id').all(id)),
    shot: (id) => q('SELECT * FROM shots WHERE id=?').get(id),
    shaUsed: (sha) => !!q('SELECT 1 FROM shots WHERE sha=?').get(sha),
    addShot: (s) => q('INSERT OR IGNORE INTO shots(exam_id,sha,ext,orig_name,sender,grp) VALUES(?,?,?,?,?,?)').run(s.exam_id, s.sha, s.ext, s.orig_name, s.sender || '', s.grp || '').changes > 0,
    pending: () => plain(q(`SELECT * FROM shots WHERE state='pending' ORDER BY id`).all()),
    readShot: (id, p) => q(`UPDATE shots SET state='read', error=?, submitted=?, name=?, subject=?, date=?, time=? WHERE id=?`).run(p.error || null, p.submitted ? 1 : 0, p.name || '', p.subject || '', p.date || '', p.time || '', id),
    decide: (id, d, rid) => q('UPDATE shots SET decision=?, decision_roster=?, decided_at=? WHERE id=?').run(d || null, rid || null, new Date().toISOString(), id),
    updateExam: (id, e) => q('UPDATE exams SET name=?, date=?, check_subject=?, start_time=?, end_time=? WHERE id=?').run(e.name, e.date, e.check_subject ? 1 : 0, e.start_time || '', e.end_time || '', id),
    row: (id) => q('SELECT * FROM roster WHERE id=?').get(id),
    mark: (id, kind, note, by) => q('UPDATE roster SET manual=?, manual_note=?, manual_by=?, manual_at=? WHERE id=?').run(kind || '', kind ? note : '', by, new Date().toISOString(), id),
    call: (id, status, note, by) => q('UPDATE roster SET call_status=?, call_note=?, call_by=?, call_at=? WHERE id=?').run(status, note, by, new Date().toISOString(), id),
    settings: () => Object.fromEntries(q('SELECT key, value FROM settings').all().map((x) => [x.key, x.value])),
    set: (k, v) => q('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v ?? '')),
    snapshot: (to) => q('VACUUM INTO ?').run(to),
    /** One exam as plain data, for a teammate's copy of the app. Roster rows are referred to by position. */
    dumpExam(id) {
      const roster = this.roster(id), at = new Map(roster.map((r, i) => [r.id, i])), pickOf = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k] ?? '']));
      return { format: 'dmcfs-exam', version: 1, exam: pickOf(this.exam(id), ['uid', 'name', 'date', 'list_name', 'check_subject', 'start_time', 'end_time']), groups: this.groups(id), roster: roster.map((r) => pickOf(r, [...FACTS, ...MARKS])),
        shots: this.shots(id).map((s) => ({ ...pickOf(s, SHOT), decision: s.decision || null, decided_at: s.decided_at || '', row: at.get(s.decision_roster) ?? null })) };
    },
    /** Adds a teammate's copy. The newest mark or decision wins; nothing on this computer is deleted. */
    mergeExam(d, hasImage) {
      return tx(() => {
        const t = (v, n = 300) => (v == null ? '' : String(v).slice(0, n));
        let id = q('SELECT id FROM exams WHERE uid=?').get(t(d.exam.uid))?.id, fresh = false, rows = 0, shots = 0, decisions = 0;
        if (!id) { id = this._insertExam({ ...d.exam, name: t(d.exam.name, 120), date: t(d.exam.date, 10), list_name: t(d.exam.list_name), uid: t(d.exam.uid) }, d.roster.map((r) => Object.fromEntries(FACTS.map((k) => [k, t(r[k])])))); fresh = true; }
        const local = this.roster(id);
        if (local.length !== d.roster.length || local.some((r, i) => r.name !== t(d.roster[i].name) || r.usn !== t(d.roster[i].usn))) throw new Error('The student list in that file is different from the list in this exam.');
        const names = [['manual', 'manual_note', 'manual_by', 'manual_at'], ['call_status', 'call_note', 'call_by', 'call_at']];
        d.roster.forEach((r, i) => { for (const k of names) if (t(r[k[3]]) > (local[i][k[3]] || '')) { q(`UPDATE roster SET ${k.map((x) => `${x}=?`).join(',')} WHERE id=?`).run(...k.map((x) => t(r[x])), local[i].id); rows++; } });
        for (const g of d.groups || []) if (t(g)) this.addGroup(id, t(g, 200));
        for (const s of d.shots) {
          if (!hasImage(s)) continue;
          let mine = q('SELECT * FROM shots WHERE exam_id=? AND sha=? AND orig_name=?').get(id, s.sha, t(s.orig_name));
          if (!mine) { this.addShot({ exam_id: id, sha: s.sha, ext: s.ext, orig_name: t(s.orig_name), sender: t(s.sender), grp: t(s.grp) }); mine = q('SELECT * FROM shots WHERE exam_id=? AND sha=? AND orig_name=?').get(id, s.sha, t(s.orig_name)); shots++; }
          if (mine.state === 'pending' && s.state === 'read') this.readShot(mine.id, { error: t(s.error), submitted: !!s.submitted, name: t(s.name), subject: t(s.subject), date: t(s.date, 10), time: t(s.time, 5) });
          if (t(s.decided_at) > (mine.decided_at || '') && [null, 'assign', 'ignore', 'notlisted'].includes(s.decision ?? null)) { q('UPDATE shots SET decision=?, decision_roster=?, decided_at=? WHERE id=?').run(s.decision ?? null, local[s.row]?.id ?? null, t(s.decided_at), mine.id); decisions++; }
        }
        return { id, fresh, rows, shots, decisions };
      });
    },
    groups: (id) => q('SELECT name FROM groups WHERE exam_id=? ORDER BY rowid').all(id).map((x) => x.name),
    addGroup: (id, name) => q('INSERT OR IGNORE INTO groups VALUES(?,?)').run(id, name),
    removeGroup: (id, name) => q('DELETE FROM groups WHERE exam_id=? AND name=?').run(id, name),
    /** Every database row that belongs to one student, across all years and sheets. */
    studentRows: (s) => plain(s.usn || s.enrol
      ? q(`SELECT * FROM students WHERE (usn!='' AND usn=?) OR (enrol!='' AND enrol=?) ORDER BY year, id`).all(s.usn || '', s.enrol || '')
      : q('SELECT * FROM students WHERE name=? ORDER BY year, id').all(s.name || '')).map((r) => ({ ...r, extra: JSON.parse(r.extra || '[]') })),
    search: (text) => plain(q(`SELECT usn, enrol, name, course, company, phone, max(year) year FROM students WHERE instr(name, ?1) OR instr(usn, ?1) OR instr(enrol, ?1) OR instr(phone, ?1) GROUP BY CASE WHEN usn!='' THEN usn ELSE id END LIMIT 12`).all(text)),
    close: () => db.close(),
  };
}
module.exports = { openDb };
