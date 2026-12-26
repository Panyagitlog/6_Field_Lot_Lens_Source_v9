'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { evaluate } = require('../core/match.cjs');
const { parseScreenshot, parseChat } = require('../core/parse.cjs');

const AUTO = 'ADVANCED SKILL CERTIFICATE IN AUTOMOTIVE MANUFACTURING', ELEC = 'SKILL CERTIFICATE IN ELECTRONICS MANUFACTURING';
const exam = { date: '2026-11-29', check_subject: 1 };
const R = (id, name, x = {}) => ({ id, sr: String(id), usn: `25JCSV${String(id).padStart(6, '0')}`, enrol: '', name, course: AUTO, phone: '', company: '', ...x });
const S = (id, name, x = {}) => ({ id, sha: 's' + id, orig_name: id + '.jpg', sender: '', state: 'read', submitted: 1, name, subject: AUTO, date: '2026-11-29', time: '10:00', ...x });
const go = (r, s, m) => { const o = evaluate(exam, r, s, m); return { ...o, shot: (i) => o.shots.find((x) => x.id === i), row: (i) => o.rows.find((x) => x.id === i) }; };

test('reads both date layouts', () => {
  const a = parseScreenshot('Exam\nSubmitted!\nCandidateASHA RAM\nPATIL\nSubjectSKILL\nCERTIFICATE IN X\nSubmitted2026-\nOn 11-29\n11:23\nAM = O <4)');
  assert.deepEqual(a, { submitted: true, name: 'ASHA RAM PATIL', subject: 'SKILL CERTIFICATE IN X', date: '2026-11-29', time: '11:23' });
  assert.equal(parseScreenshot('Exam Submitted! Candidate A B Subject C Submitted 2026-11-29 On 12:05 PM').time, '12:05');
  assert.equal(parseScreenshot('Candidate lSSAC T Subject C').name, 'ISSAC T');
  assert.equal(parseScreenshot('hello').submitted, false);
});
test('reads Android and iPhone chat exports', () => {
  const m = parseChat('29/11/26, 11:40\u202fam - +91 98765 43210: \u200eIMG-20261129-WA0001.jpg (file attached)\n[29/11/26, 11:41:02 AM] Asha: \u200e<attached: 0002-PHOTO.jpg>\n29/11/26, 11:42 - Asha: done sir');
  assert.equal(m.get('img-20261129-wa0001.jpg'), '+91 98765 43210'); assert.equal(m.get('0002-photo.jpg'), 'Asha'); assert.equal(m.size, 2);
});
test('group name from a WhatsApp export file', () => {
  const { groupFromZip: g } = require('../core/intake.cjs');
  assert.equal(g('/x/WhatsApp Chat with FY Batch 14 (2).zip'), 'FY Batch 14'); assert.equal(g('WhatsApp Chat - TDK.zip'), 'TDK'); assert.equal(g('photos.zip'), '');
});
test('done only on exact name, subject and date', () => {
  const r = go([R(1, 'ASHA RAM PATIL'), R(2, 'VIJAY MORE')], [S(1, 'PATIL ASHA RAM'), S(2, 'VIJAY MORE', { date: '2026-11-22' })]);
  assert.equal(r.shot(1).status, 'done'); assert.equal(r.row(1).status, 'done');
  assert.equal(r.shot(2).status, 'review'); assert.equal(r.row(2).status, 'review');
});
test('misread name is suggested, never auto-done', () => {
  const r = go([R(1, 'ASHA RAM PATIL')], [S(1, 'ASHA RAM PATLL')]);
  assert.equal(r.shot(1).status, 'review'); assert.equal(r.shot(1).suggestions[0].id, 1);
});
test('duplicates: same image, same time, different time', () => {
  const r = go([R(1, 'ASHA RAM PATIL')], [S(1, 'ASHA RAM PATIL'), S(2, 'ASHA RAM PATIL', { sha: 's1' }), S(3, 'ASHA RAM PATIL'), S(4, 'ASHA RAM PATIL', { time: '11:00' })]);
  assert.deepEqual([1, 2, 3, 4].map((i) => r.shot(i).status), ['done', 'duplicate', 'duplicate', 'review']); assert.equal(r.row(1).extra, 2);
});
test('same name twins need a person, or the sender phone', () => {
  const l = [R(1, 'MANJU', { phone: '9000000001' }), R(2, 'MANJU', { phone: '9000000002' })];
  assert.equal(go(l, [S(1, 'MANJU')]).shot(1).status, 'review');
  assert.equal(go(l, [S(1, 'MANJU', { sender: '+91 90000 00002' })]).row(2).status, 'done');
  assert.equal(go([R(1, 'VENKATESH'), R(2, 'VENKATESH B')], [S(1, 'VENKATESH')]).shot(1).status, 'review');
});
test('subject separates same names; wrong subject is reviewed', () => {
  const l = [R(1, 'MANJU'), R(2, 'MANJU', { course: ELEC })];
  assert.equal(go(l, [S(1, 'MANJU', { subject: ELEC })]).row(2).status, 'done');
  assert.equal(go([R(1, 'ASHA PATIL')], [S(1, 'ASHA PATIL', { subject: ELEC })]).shot(1).status, 'review');
});
test('not in list, unknown, list duplicates, manual decisions', () => {
  const m = [{ name: 'OLD STUDENT', usn: '24JCSV000009', course: AUTO }];
  const r = go([R(1, 'ASHA PATIL'), R(2, 'ASHA PATIL', { usn: '25JCSV000001' })], [S(1, 'OLD STUDENT'), S(2, 'NOBODY KNOWN'), S(3, 'XX', { decision: 'assign', decision_roster: 1 }), S(4, 'YY', { decision: 'ignore' })], m);
  assert.equal(r.shot(1).status, 'notlisted'); assert.equal(r.shot(2).status, 'review'); assert.equal(r.row(1).status, 'done'); assert.equal(r.row(2).status, 'duplicate'); assert.equal(r.shot(4).status, 'ignored');
  assert.equal(r.totals.listed, 1);
});
test('marks by hand, absent and the time window', () => {
  const ex = { ...exam, start_time: '10:00', end_time: '11:30' };
  const o = evaluate(ex, [R(1, 'ASHA PATIL', { manual: 'absent', manual_note: 'x' }), R(2, 'VIJAY MORE', { manual: 'done', manual_note: 'seen on portal' }), R(3, 'SUNIL JOSHI', { manual: 'absent', manual_note: 'leave' }), R(4, 'KIRAN SHAH')],
    [S(1, 'ASHA PATIL', { time: '11:45' }), S(4, 'KIRAN SHAH', { time: '11:30' })]);
  assert.deepEqual(o.rows.map((r) => r.status), ['done', 'done', 'absent', 'done']);
  assert.deepEqual(o.rows.map((r) => r.timing), ['late', '', '', '']);
  const t = o.totals; assert.equal(t.done + t.rowReview + t.missing + t.absent, t.listed); assert.equal(t.byHand, 1);
});
test('team file: newest change wins and nothing is lost; backup opens', async () => {
  const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
  const { openDb } = require('../core/db.cjs'), { makeIntake } = require('../core/intake.cjs'), share = require('../core/share.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'et-')), pc = (n) => { const d = path.join(root, n); fs.mkdirSync(d); const db = openDb(path.join(d, 'a.db')); return { db, store: path.join(d, 's'), intake: makeIntake(db, path.join(d, 's')) }; };
  const a = pc('a'), b = pc('b'), jpg = (n) => { const f = path.join(root, `${n}.jpg`); fs.writeFileSync(f, Buffer.from([0xff, 0xd8, n])); return f; }, wait = () => new Promise((r) => setTimeout(r, 5));
  const row = (n) => ({ sr: n, usn: `25JCSV00000${n}`, enrol: '', name: `NAME ${n}`, course: '', phone: '', company: '' });
  const id = a.db.addExam({ name: 'E', date: '2026-11-29', list_name: 'L', check_subject: 1 }, [row(1), row(2)]);
  a.db.addGroup(id, 'G'); await a.intake.add(id, [jpg(1)], 'G'); const f = path.join(root, 'x.dmcfsexam');
  await share.writeExamFile(a.db, id, a.store, f);
  const m = await share.readExamFile(b.db, f, b.store); assert.equal(m.fresh, true); assert.equal(m.shots, 1); assert.deepEqual(b.db.groups(m.id), ['G']);
  a.db.mark(a.db.roster(id)[0].id, 'absent', 'old', 'A'); await wait();
  b.db.mark(b.db.roster(m.id)[0].id, 'done', 'new', 'B'); await b.intake.add(m.id, [jpg(2)]); const s = b.db.shots(m.id)[0]; b.db.readShot(s.id, { name: 'X' }); b.db.decide(s.id, 'assign', b.db.roster(m.id)[1].id);
  await share.writeExamFile(b.db, m.id, b.store, f);
  const n = await share.readExamFile(a.db, f, a.store); assert.equal(n.fresh, false); assert.equal(n.id, id); assert.equal(n.shots, 1);
  assert.equal(a.db.roster(id)[0].manual, 'done'); assert.equal(a.db.shots(id)[0].decision_roster, a.db.roster(id)[1].id); assert.equal(a.db.exams().length, 1);
  await share.writeExamFile(a.db, id, a.store, f); assert.equal((await share.readExamFile(b.db, f, b.store)).rows, 0);
  const to = await share.backup(a.db, a.store, root, '2026-12-25'); assert.equal(share.inspect(to).shots, 2); await share.backup(a.db, a.store, root, '2026-12-25');
  assert.throws(() => share.inspect(jpg(3)), /not a working/); await assert.rejects(share.readExamFile(a.db, jpg(4), a.store));
  fs.writeFileSync(path.join(root, 'DMCFS-Exam-Tracker-Windows-1.10.0.zip'), ''); assert.equal(share.newer(root, '1.2.0').version, '1.10.0'); assert.equal(share.newer(root, '1.10.0'), null);
  a.db.close(); b.db.close(); fs.rmSync(root, { recursive: true });
});
test('history counts only exams that have happened, and finds list problems', () => {
  const { insights, history, listCheck } = require('../core/insights.cjs');
  const mk = (id, date, shots) => { const e = { id, name: 'E' + id, date, check_subject: 1 }; return { exam: e, ...evaluate(e, [R(1, 'ASHA PATIL', { company: 'C' }), R(2, 'ASHA PATEL'), R(3, 'VIJAY MORE')], shots.map((s) => ({ ...s, date }))) }; };
  const st = [mk(3, '2027-01-03', []), mk(2, '2026-12-20', [S(1, 'VIJAY MORE')]), mk(1, '2026-12-13', [S(1, 'VIJAY MORE')])], i = insights(st, '2026-12-25');
  assert.equal(i.exams.length, 2); assert.equal(i.waiting, 1); assert.deepEqual(i.repeat.map((p) => p.name), ['ASHA PATEL', 'ASHA PATIL']);
  assert.deepEqual(history(st, { usn: '25JCSV000003' }, '2026-12-25').map((h) => [h.status, h.open]), [['missing', true], ['done', false], ['done', false]]);
  assert.ok(listCheck(st[0].rows, []).some((x) => /similar/.test(x.title) && x.rows.length === 1));
});
