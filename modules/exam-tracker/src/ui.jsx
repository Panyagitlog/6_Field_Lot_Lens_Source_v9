import React, { useEffect, useRef, useState } from 'react';
import { Check, X, Undo2, GraduationCap } from 'lucide-react';
import { calm } from './art.jsx';

export const et = window.et;
export const dmy = (d) => (d ? d.split('-').reverse().join('-') : '');
export const ampm = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
export const n = (x) => Number(x || 0).toLocaleString('en-IN');
export const plural = (c, w) => `${n(c)} ${w}${c === 1 ? '' : 's'}`;
export const Tag = ({ s, children }) => <span className={`tag ${s}`}>{children}</span>;

export function Facts({ s, r, exam }) {
  const line = (k, a, b, same) => <tr><th>{k}</th><td>{a || 'Not read'}</td><td>{b}</td><td>{b && a ? same ? <Check size={16} className="yes" aria-label="Same" /> : <X size={16} className="no" aria-label="Different" /> : null}</td></tr>;
  const w = (x) => String(x || '').toUpperCase().replace(/[^A-Z ]/g, ' ').split(' ').filter(Boolean).sort().join(' ');
  const c = (x) => w(String(x || '').replace(/\(?LEVEL\s*-?\s*\d\)?/gi, ''));
  return <table className="facts"><thead><tr><th /><th>Screenshot</th><th>Exam list</th><th /></tr></thead><tbody>
    {line('Name', s.name, r?.name, w(s.name) === w(r?.name))}{line('Subject', s.subject, r?.course, c(s.subject) === c(r?.course))}{line('Date', dmy(s.date), dmy(exam.date), s.date === exam.date)}{line('Time', ampm(s.time), '', true)}
    <tr><th>Login ID</th><td>Not shown on page</td><td>{r?.usn}</td><td /></tr>{(s.sender || r?.phone) && <tr><th>Phone</th><td>{s.sender || 'Not known'}</td><td>{r?.phone}</td><td /></tr>}{s.grp && <tr><th>Group</th><td>{s.grp}</td><td /><td /></tr>}</tbody></table>;
}

export function Viewer({ s, d, close, decide }) {
  const r = d.rows.find((x) => x.id === s.roster_id), ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} className="viewer" onClose={close} onClick={(e) => e.target === ref.current && ref.current.close()}><div>
    <div className="paper"><img src={`shot://i/${s.id}`} alt={`Screenshot ${s.orig_name}`} /></div>
    <div className="judge"><div className="top"><Tag s={s.status}>{s.remark}</Tag><button className="icon" aria-label="Close" onClick={() => ref.current.close()}><X size={18} /></button></div><h2>{s.reason}</h2><Facts s={s} r={r} exam={d.exam} /><p className="hint">{s.orig_name}</p>
      {s.decision ? <button className="btn" onClick={() => decide(s.id, null)}><Undo2 size={16} />Undo my decision</button> : s.status !== 'pending' && s.status !== 'ignored' && <button className="btn" onClick={() => decide(s.id, 'ignore')}><X size={16} />Ignore image</button>}</div></div></dialog>;
}


const YEARS = { 1: 'First year', 2: 'Second year', 3: 'Third year' };
/** One student: exam status, their screenshots, and every row the database holds for them. */
export function Student({ who, d, close }) {
  const ref = useRef(), [rows, setRows] = useState(null), [past, setPast] = useState([]);
  const r = d.rows.find((x) => (who.usn ? x.usn === who.usn : x.id === who.id && x.name === who.name));
  useEffect(() => { ref.current.showModal(); et.studentRows({ usn: who.usn, enrol: who.enrol, name: who.name }).then(setRows, () => setRows([])); et.history({ usn: who.usn, enrol: who.enrol, name: who.name }).then(setPast, () => {}); }, []);
  const shots = r ? d.shots.filter((s) => s.roster_id === r.id) : [], me = r || who;
  return <dialog ref={ref} className="student" onClose={close} onClick={(e) => e.target === ref.current && ref.current.close()}><div>
    <header className="top"><div className="row"><span className={`face ${r?.status || ''}`}><GraduationCap size={26} /></span><div><h2>{me.name}</h2><p>{[me.usn, me.enrol, me.phone].filter(Boolean).join(', ')}</p></div></div><button className="icon" aria-label="Close" onClick={() => ref.current.close()}><X size={18} /></button></header>
    <div className="status">{r ? <><Tag s={r.status}>{r.remark}</Tag><span>{r.submitted_time ? `Submitted ${dmy(r.submitted_date)} at ${ampm(r.submitted_time)}` : r.byHand ? `Marked by hand: ${r.manual_note}` : 'No confirmed submission yet'}{r.call_status && `. Call: ${r.call_status}${r.call_note ? `, ${r.call_note}` : ''}`}</span></> : <><Tag s="notlisted">Not in Exam List</Tag><span>This student is in the database only</span></>}</div>
    {shots.length > 0 && <div className="thumbs">{shots.map((s) => <figure key={s.id}><img src={`shot://i/${s.id}`} alt={`Screenshot ${s.orig_name}`} /><figcaption><Tag s={s.status}>{s.remark}</Tag></figcaption></figure>)}</div>}
    {past.length > 1 && <><h3>Exam history</h3><ol className="past">{past.map((h) => <li key={h.id}><Tag s={h.open && h.status === 'missing' ? 'pending' : h.status}>{h.open && h.status === 'missing' ? 'Not started' : h.remark}</Tag><b>{h.name}</b><span>{dmy(h.date)} {ampm(h.time)}</span></li>)}</ol></>}
    <h3>All records in the student database</h3>
    {rows && (rows.length ? <div className="records">{rows.map((x) => <section key={x.id}><b>{YEARS[x.year] || 'Record'}, {x.sheet}</b><dl>{[['Course', x.course], ['Company', x.company], ['Phone', x.phone], ...x.extra].filter((y) => y[1]).map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>)}</div> : <p className="hint">No record found. Import your result sheets under Student database.</p>)}
  </div></dialog>;
}

/** A number that counts to its new value. */
export function Count({ v }) {
  const [x, setX] = useState(v), from = useRef(v);
  useEffect(() => {
    const a = from.current; from.current = v;
    if (a === v || calm()) return setX(v);
    const t0 = performance.now(); let id;
    const f = (t) => { const k = Math.min(1, (t - t0) / 600); setX(Math.round(a + (v - a) * (1 - (1 - k) ** 3))); if (k < 1) id = requestAnimationFrame(f); };
    id = requestAnimationFrame(f); return () => cancelAnimationFrame(id);
  }, [v]);
  return n(x);
}
