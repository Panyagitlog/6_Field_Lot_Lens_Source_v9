'use strict';
const { nameKey, nameScore, sameSubject } = require('./text.cjs');
const who = (r) => r.usn || r.enrol || nameKey(r.name);
const missed = (r) => r.status === 'missing' || r.status === 'absent';
/** An exam counts towards history once its date has come and screenshots have been added. */
const counts = (s, today) => s.exam.date <= today && s.totals.shots > 0;

/** Compare exams, companies and repeat absentees. `states` are evaluated exams, newest first. */
function insights(states, today) {
  const used = states.filter((s) => counts(s, today)).slice(0, 12), co = new Map(), people = new Map();
  used.forEach((s, i) => {
    for (const r of s.rows) {
      if (r.status === 'duplicate') continue;
      const c = r.company || 'Company not given';
      if (!co.has(c)) co.set(c, { name: c, n: 0, cells: used.map(() => ({ n: 0, done: 0 })) });
      const x = co.get(c); x.n++; x.cells[i].n++; if (r.status === 'done') x.cells[i].done++;
      const k = who(r);
      if (!people.has(k)) people.set(k, { name: r.name, usn: r.usn, enrol: r.enrol, phone: r.phone, company: r.company, listed: 0, missed: [] });
      const p = people.get(k); p.listed++; if (missed(r)) p.missed.push({ name: s.exam.name, date: s.exam.date, remark: r.remark });
    }
  });
  return {
    exams: used.map((s) => ({ ...s.exam, ...s.totals })), waiting: states.length - used.length,
    companies: [...co.values()].sort((a, b) => b.n - a.n).slice(0, 25),
    repeat: [...people.values()].filter((p) => p.missed.length > 1).sort((a, b) => b.missed.length - a.missed.length || a.name.localeCompare(b.name)).slice(0, 300),
  };
}
function history(states, s, today) {
  const k = who(s);
  return states.flatMap((x) => { const r = x.rows.find((y) => y.status !== 'duplicate' && who(y) === k); return r ? [{ id: x.exam.id, name: x.exam.name, date: x.exam.date, status: r.status, remark: r.remark, time: r.submitted_time, open: !counts(x, today) }] : []; });
}

/** Problems in an uploaded list that are easier to fix before the exam. */
function listCheck(rows, master) {
  const live = rows.filter((r) => r.status !== 'duplicate'), out = [], known = new Set(master.map((m) => m.usn));
  const put = (title, help, list) => list.length && out.push({ title, help, rows: list.map((r) => ({ id: r.id, sr: r.sr, name: r.name, usn: r.usn, company: r.company, with: r.with || '' })) });
  put('Same student listed twice', 'Only the first row is counted.', rows.filter((r) => r.status === 'duplicate').map((r) => ({ ...r, with: `Sr No ${r.dup_of}` })));
  const twins = [];
  if (live.length <= 1500) for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) if (Math.abs(live[i].name.length - live[j].name.length) < 5 && nameScore(live[i].name, live[j].name, 88) >= 88 && (!live[i].course || !live[j].course || sameSubject(live[i].course, live[j].course))) twins.push({ ...live[i], with: `${live[j].name}, ${live[j].usn}` });
  put('Same or very similar names', 'Their screenshots go to Need review, because the page does not show a login ID.', twins);
  put('No phone number', 'These students cannot be called or matched by WhatsApp number.', live.filter((r) => !r.phone));
  put('No login ID', 'Add the login ID in the Excel list if you have it.', live.filter((r) => !r.usn));
  if (known.size) put('Login ID not in the student database', 'The login ID may have a typing mistake.', live.filter((r) => r.usn && !known.has(r.usn)));
  put('No course name', 'The subject on the screenshot cannot be checked for these students.', live.filter((r) => !r.course));
  return out;
}
module.exports = { insights, history, listCheck };
