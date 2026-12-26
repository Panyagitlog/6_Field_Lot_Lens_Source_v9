'use strict';
const { nameKey, tightKey, nameScore, sameSubject, phone10, cleanName } = require('./text.cjs');

const REMARK = { done: 'Exam Done', duplicate: 'Duplicate Entry', review: 'Need Review', missing: 'Not Received', absent: 'Absent', notlisted: 'Not in Exam List', ignored: 'Ignored', pending: 'Reading' };
const LOOKALIKE = 88; // another listed name this close means a person must decide
const SUGGEST = 62;

const fmtDate = (d) => (d ? d.split('-').reverse().join('-') : '');
function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function indexNames(rows) {
  const map = new Map();
  for (const r of rows)
    for (const k of new Set(['w:' + nameKey(r.name), 't:' + tightKey(r.name)])) {
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    }
  return (name) => [...new Set([...(map.get('w:' + nameKey(name)) || []), ...(map.get('t:' + tightKey(name)) || [])])];
}

/**
 * Pure function: exam + list + screenshots -> a status for every list row and every screenshot.
 * "Exam Done" is only given automatically when the submission text, exam date, name and subject
 * all agree and exactly one listed student fits. Anything else goes to a person.
 */
function evaluate(exam, roster, shots, master = []) {
  // Same student listed twice in the uploaded list
  const firstRow = new Map(), rowDup = new Map();
  for (const r of roster) {
    const k = r.usn || r.enrol || `${nameKey(r.name)}|${cleanName(r.course)}|${phone10(r.phone)}`;
    if (firstRow.has(k)) rowDup.set(r.id, firstRow.get(k)); else firstRow.set(k, r);
  }
  const listed = roster.filter((r) => !rowDup.has(r.id));
  const byId = new Map(listed.map((r) => [r.id, r]));
  const find = indexNames(listed), findMaster = indexNames(master);
  const checkSubject = exam.check_subject !== 0;
  const fits = (r, subj) => !checkSubject || !r.course || sameSubject(r.course, subj);
  const near = new Map();
  const lookalikes = (r) => {
    if (!near.has(r.id)) near.set(r.id, listed.filter((o) => o !== r && nameScore(o.name, r.name, LOOKALIKE) >= LOOKALIKE));
    return near.get(r.id);
  };

  function auto(s) {
    const suggest = () => !s.name ? [] : listed.map((r) => ({ id: r.id, score: Math.round(nameScore(r.name, s.name, SUGGEST)) }))
      .filter((x) => x.score >= SUGGEST).sort((a, b) => b.score - a.score).slice(0, 5);
    const review = (reason, ids) => ({ status: 'review', reason, suggestions: ids ? ids.map((r) => ({ id: r.id, score: Math.round(nameScore(r.name, s.name)) })) : suggest() });
    if (s.error) return review('This image could not be opened');
    if (!s.submitted && !s.name) return review('No exam submission page found in this image');
    if (!s.submitted) return review('"Exam Submitted" message is not visible');
    if (!s.name) return review('Candidate name could not be read');
    if (!s.date) return review('Submission date could not be read');
    if (s.date !== exam.date) return review(`Submitted on ${fmtDate(s.date)}, not on the exam date`);
    if (!s.time) return review('Submission time could not be read');
    const exact = find(s.name);
    if (!exact.length) {
      const m = findMaster(s.name).filter((r) => !checkSubject || !r.course || !s.subject || sameSubject(r.course, s.subject));
      const all = m.length ? m : findMaster(s.name);
      const close = suggest().filter((x) => x.score >= LOOKALIKE);
      if (all.length && !close.length) return { status: 'notlisted', reason: 'Student is in the database but not in this exam list', master: all.slice(0, 3), suggestions: [] };
      return review(close.length ? 'Name is close to a listed student but not the same' : 'Name is not in this exam list or the student database');
    }
    if (checkSubject && !s.subject) return review('Subject could not be read', exact);
    const ok = exact.filter((r) => fits(r, s.subject));
    if (!ok.length) return review('Name matches but the subject is different', exact);
    const pool = [...new Set([...ok, ...ok.flatMap(lookalikes).filter((r) => fits(r, s.subject))])];
    if (pool.length === 1) return { status: 'match', roster_id: ok[0].id, reason: 'Name, subject and date match' };
    const from = phone10(s.sender);
    const byPhone = from ? ok.filter((r) => phone10(r.phone) === from) : [];
    if (byPhone.length === 1) return { status: 'match', roster_id: byPhone[0].id, reason: 'Same or similar names in the list; decided by the sender\'s phone number' };
    return review(ok.length > 1 ? `${ok.length} listed students have this name and subject` : 'Another listed student has a very similar name', pool);
  }

  const res = new Map(), bySha = new Map(), groups = new Map();
  const ordered = [...shots].sort((a, b) => a.id - b.id);
  for (const s of ordered) {
    if (s.decision === 'ignore') { res.set(s.id, { status: 'ignored', reason: 'Ignored by you' }); if (!bySha.has(s.sha)) bySha.set(s.sha, s); continue; }
    const first = bySha.get(s.sha);
    if (first && !s.decision) { res.set(s.id, { status: 'copy', of: first.id }); continue; }
    if (!first) bySha.set(s.sha, s);
    if (s.state === 'pending') { res.set(s.id, { status: 'pending', reason: 'Waiting to be read' }); continue; }
    let r;
    if (s.decision === 'assign' && byId.has(s.decision_roster)) r = { status: 'match', roster_id: s.decision_roster, reason: 'Confirmed by you', manual: true };
    else if (s.decision === 'notlisted') r = { status: 'notlisted', reason: 'Marked as not in list by you', suggestions: [] };
    else r = auto(s);
    res.set(s.id, r);
    if (r.status === 'match') { if (!groups.has(r.roster_id)) groups.set(r.roster_id, []); groups.get(r.roster_id).push(s); }
  }
  const doneBy = new Map();
  for (const [rid, list] of groups) {
    list.sort((a, b) => `${a.date} ${a.time || '99'}`.localeCompare(`${b.date} ${b.time || '99'}`) || a.id - b.id);
    const [win, ...rest] = list;
    res.get(win.id).status = 'done';
    doneBy.set(rid, win);
    for (const s of rest) {
      const r = res.get(s.id);
      if (r.manual || (s.date === win.date && s.time === win.time)) Object.assign(r, { status: 'duplicate', reason: r.manual ? 'Second screenshot, confirmed by you' : 'Same student and same submission time' });
      else Object.assign(r, { status: 'review', reason: `Already done with a ${fmtTime(win.time)} submission; this one says ${fmtTime(s.time)}`, suggestions: [{ id: rid, score: 100 }], roster_id: null });
    }
  }
  for (const s of ordered) {
    const r = res.get(s.id);
    if (r.status !== 'copy') continue;
    const o = res.get(r.of);
    if (o.status === 'ignored') Object.assign(r, { status: 'ignored', reason: 'Copy of an ignored image' });
    else Object.assign(r, { status: 'duplicate', reason: 'Exactly the same image was already received', roster_id: o.roster_id || null });
  }

  const dupCount = new Map(), inReview = new Set();
  for (const r of res.values()) {
    if (r.status === 'duplicate' && r.roster_id) dupCount.set(r.roster_id, (dupCount.get(r.roster_id) || 0) + 1);
    if (r.status === 'review') for (const x of r.suggestions || []) if (x.score >= LOOKALIKE) inReview.add(x.id);
  }
  const rows = roster.map((r) => {
    const dup = rowDup.get(r.id), win = doneBy.get(r.id);
    // A screenshot always counts over a mark made by hand
    const status = dup ? 'duplicate' : win || r.manual === 'done' ? 'done' : inReview.has(r.id) ? 'review' : r.manual === 'absent' ? 'absent' : 'missing';
    const timing = !win?.time ? '' : exam.end_time && win.time > exam.end_time ? 'late' : exam.start_time && win.time < exam.start_time ? 'early' : '';
    const byHand = !dup && !win && (status === 'done' || status === 'absent');
    return { ...r, timing, byHand, status, remark: REMARK[status], dup_of: dup ? dup.sr : null, shot_id: win?.id ?? null, submitted_time: win?.time || '', submitted_date: win?.date || '', extra: dupCount.get(r.id) || 0 };
  });
  const out = ordered.map((s) => ({ ...s, ...res.get(s.id), remark: REMARK[res.get(s.id).status] }));
  const count = (l, k) => l.filter((x) => x.status === k).length;
  return {
    rows, shots: out,
    totals: {
      listed: listed.length, listRows: roster.length, done: count(rows, 'done'), rowReview: count(rows, 'review'), missing: count(rows, 'missing'), listDuplicates: rowDup.size, absent: count(rows, 'absent'), byHand: rows.filter((r) => r.status === 'done' && r.byHand).length, late: rows.filter((r) => r.timing === 'late').length, early: rows.filter((r) => r.timing === 'early').length,
      shots: out.length, review: count(out, 'review'), duplicate: count(out, 'duplicate'), notlisted: count(out, 'notlisted'), ignored: count(out, 'ignored'), pending: count(out, 'pending'),
    },
  };
}
/** The note shown beside a student in the app and the report. */
function rowNote(r) {
  if (r.dup_of) return `Same student as Sr No ${r.dup_of}`;
  if (r.byHand) return `Marked by ${r.manual_by || 'hand'}: ${r.manual_note}`;
  return r.timing === 'late' ? 'Submitted after the end time' : r.timing === 'early' ? 'Submitted before the start time' : '';
}
module.exports = { rowNote, evaluate, REMARK, fmtDate, fmtTime };
