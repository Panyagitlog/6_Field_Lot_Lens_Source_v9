import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Check, PhoneCall, MessageSquareText, UserCheck, CircleCheckBig, X } from 'lucide-react';
import { et, dmy, n, plural, Tag } from './ui.jsx';
import { ClearArt } from './art.jsx';

const LANG = {
  en: ['English', (e, c, l) => `*${e.name}*, ${dmy(e.date)}\n${c}\n\nWe have not received the exam screenshot from these students. If you have submitted the exam, please send the "Exam Submitted" screenshot in this group.\n\n${l}`],
  hi: ['हिन्दी', (e, c, l) => `*${e.name}*, ${dmy(e.date)}\n${c}\n\nइन विद्यार्थियों का परीक्षा का स्क्रीनशॉट अभी तक नहीं मिला है। यदि आपने परीक्षा सबमिट कर दी है, तो कृपया "Exam Submitted" वाला स्क्रीनशॉट इस ग्रुप में भेजें।\n\n${l}`],
  mr: ['मराठी', (e, c, l) => `*${e.name}*, ${dmy(e.date)}\n${c}\n\nया विद्यार्थ्यांचा परीक्षेचा स्क्रीनशॉट अद्याप मिळालेला नाही. तुम्ही परीक्षा सबमिट केली असेल, तर कृपया "Exam Submitted" दिसणारा स्क्रीनशॉट या ग्रुपमध्ये पाठवा.\n\n${l}`],
};
const CALLS = ['Called', 'No answer', 'Will submit', 'Wrong number'];
const NONE = 'Company not given';

/** Everyone without a screenshot, by company: message to paste, calls to make, marks by hand. */
export function FollowUp({ d, setD, run, say, person }) {
  const [co, setCo] = useState(''), [calls, setCalls] = useState(''), [lang, setLang] = useState('en'), [mark, setMark] = useState(null), [copied, setCopied] = useState('');
  useEffect(() => { et.info().then((i) => LANG[i.settings.msgLang] && setLang(i.settings.msgLang)); }, []);
  const all = useMemo(() => d.rows.filter((r) => r.status === 'missing' || r.status === 'absent'), [d]);
  const left = all.filter((r) => r.status === 'missing');
  const groups = useMemo(() => { const m = new Map(); for (const r of left) { const k = r.company || NONE; m.set(k, [...(m.get(k) || []), r]); } return [...m].sort((a, b) => b[1].length - a[1].length); }, [d]);
  const rows = all.filter((r) => (!co || (r.company || NONE) === co) && (!calls || (calls === 'none' ? !r.call_status && r.status === 'missing' : r.call_status === calls)));
  const people = co ? left.filter((r) => (r.company || NONE) === co) : left;
  const text = LANG[lang][1](d.exam, co, people.map((r, i) => `${i + 1}. ${r.name}`).join('\n')).replace(/\n\n\n/g, '\n\n');
  const copy = async () => { await run(() => et.copy(text)); setCopied(text); say(`Message copied with ${plural(people.length, 'name')}`); };
  const save = async (fn) => { const x = await run(fn); if (x) setD(x); return x; };
  if (!all.length) return <div className="art-none"><ClearArt /><h2>No one left to follow up</h2><p>Every student in the list has a screenshot or a mark.</p></div>;
  return <div className="follow">
    <ol className="queue"><li><button className={co ? '' : 'on'} onClick={() => setCo('')}><b>All companies</b><small>{plural(left.length, 'student')} remaining</small></button></li>{groups.map(([k, l]) => <li key={k}><button className={co === k ? 'on' : ''} onClick={() => setCo(k)}><b>{k}</b><small>{n(l.length)} remaining</small></button></li>)}</ol>
    <div className="followmain">
      <section className="msg"><header className="top"><h2><MessageSquareText size={18} />Reminder message</h2><div className="row"><div className="seg" role="group" aria-label="Message language">{Object.entries(LANG).map(([k, v]) => <button key={k} aria-pressed={lang === k} onClick={() => { setLang(k); et.set('msgLang', k); }}>{v[0]}</button>)}</div><button className="btn main" disabled={!people.length} onClick={copy}>{copied === text ? <Check size={16} /> : <Copy size={16} />}{copied === text ? 'Copied' : 'Copy message'}</button></div></header>
        <pre>{text}</pre><p className="hint">Paste it into the company's WhatsApp group yourself. The app does not send messages.</p></section>
      <div className="filters"><h2><PhoneCall size={18} />Call list</h2><select aria-label="Call status" value={calls} onChange={(e) => setCalls(e.target.value)}><option value="">All calls</option><option value="none">Not called yet</option>{CALLS.map((c) => <option key={c}>{c}</option>)}</select><span>{plural(rows.length, 'student')}</span></div>
      <table className="grid"><thead><tr><th>Student</th><th>Phone</th><th>Call</th><th>Call note</th><th>Remark</th><th /></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td><button className="person" onClick={() => person(r)}>{r.name}</button>{!co && <small className="cut">{r.company}</small>}</td><td className="when">{r.phone || 'No number'}</td>
          <td><select aria-label={`Call status for ${r.name}`} className={r.call_status ? 'set' : ''} value={r.call_status || ''} onChange={(e) => save(() => et.call(r.id, e.target.value, r.call_note))}><option value="">Not called</option>{CALLS.map((c) => <option key={c}>{c}</option>)}</select></td>
          <td><input key={r.call_note} aria-label={`Call note for ${r.name}`} defaultValue={r.call_note} maxLength={200} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} onBlur={(e) => e.target.value.trim() !== (r.call_note || '') && save(() => et.call(r.id, r.call_status || '', e.target.value))} /></td>
          <td><Tag s={r.status}>{r.remark}</Tag>{r.byHand && <small>{r.manual_note}</small>}</td><td><button className="btn small" onClick={() => setMark(r)}><UserCheck size={15} />Mark</button></td></tr>)}</tbody></table>
      {!rows.length && <p className="none">No student matches this filter.</p>}
    </div>
    {mark && <MarkDialog r={mark} close={() => setMark(null)} save={async (k, t) => { if (await save(() => et.mark(mark.id, k, t))) { setMark(null); say(k ? `${mark.name} marked ${k === 'done' ? 'Exam Done' : 'Absent'}` : 'Mark removed'); } }} />}
  </div>;
}

export function MarkDialog({ r, close, save }) {
  const ref = useRef(), [k, setK] = useState(r.manual || 'absent'), [t, setT] = useState(r.manual_note || '');
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} className="help" onClose={close}><form onSubmit={(e) => { e.preventDefault(); save(k, t); }}><header className="top"><h2>{r.name}</h2><button type="button" className="icon" aria-label="Close" onClick={() => ref.current.close()}><X size={18} /></button></header>
    <div className="choice">{[['absent', 'Absent', X, 'Did not write the exam'], ['done', 'Exam Done', CircleCheckBig, 'Confirmed without a screenshot']].map(([v, l, I, s]) => <label key={v} className={k === v ? 'on' : ''}><input type="radio" name="mark" checked={k === v} onChange={() => setK(v)} /><I size={20} /><span><b>{l}</b><small>{s}</small></span></label>)}</div>
    <label>Reason<input required autoFocus value={t} maxLength={200} placeholder={k === 'done' ? 'Coordinator checked the portal' : 'On leave, informed by phone'} onChange={(e) => setT(e.target.value)} /></label>
    <p className="hint">The reason appears in the Excel report. If a matching screenshot arrives later, it replaces this mark.</p>
    <div className="row"><button className="btn main" disabled={!t.trim()}>Save mark</button>{r.manual && <button type="button" className="btn" onClick={() => save('', '')}>Remove mark</button>}<button type="button" className="btn" onClick={() => ref.current.close()}>Cancel</button></div></form></dialog>;
}

export function ListCheck({ id, run, stamp }) {
  const [l, setL] = useState(null);
  useEffect(() => { run(() => et.listCheck(id)).then((x) => x && setL(x)); }, [id, stamp, run]);
  if (!l) return <p className="none">Checking the list</p>;
  if (!l.length) return <div className="art-none"><ClearArt /><h2>The list looks good</h2><p>No repeated students, missing details or similar names.</p></div>;
  return <div className="checks">{l.map((g) => <details key={g.title} open={g.rows.length <= 12}><summary><b>{g.title}</b><span>{n(g.rows.length)}</span><small>{g.help}</small></summary><table className="grid"><tbody>{g.rows.slice(0, 200).map((r, i) => <tr key={i}><td>{r.sr}</td><td><b>{r.name}</b></td><td>{r.usn}</td><td>{r.with}</td><td className="cut">{r.company}</td></tr>)}</tbody></table>{g.rows.length > 200 && <p className="hint">Showing the first 200.</p>}</details>)}</div>;
}
