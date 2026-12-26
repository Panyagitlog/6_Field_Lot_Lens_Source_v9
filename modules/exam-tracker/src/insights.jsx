import React, { useEffect, useState } from 'react';
import { et, dmy, n, plural } from './ui.jsx';
import { ChartArt } from './art.jsx';

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
export function Insights({ run, setPage }) {
  const [d, setD] = useState(null);
  useEffect(() => { run(et.insights).then((x) => x && setD(x)); }, [run]);
  if (!d) return <section className="pad"><h1>Insights</h1></section>;
  const ex = [...d.exams].reverse();
  return <section className="pad insights"><header className="top"><div><h1>Insights</h1><p>{ex.length ? `${plural(ex.length, 'exam')} with screenshots, newest first` : 'Compares your exams with each other'}</p></div></header>
    {!ex.length ? <div className="art-none"><ChartArt /><h2>Nothing to compare yet</h2><p>An exam appears here after its date has come and screenshots have been added.</p></div> : <>
      <h2>Exam by exam</h2>
      <div className="sheet"><table className="grid click"><thead><tr><th>Exam</th><th>Date</th><th className="wide">Completed</th><th className="num">Students</th><th className="num">Not received</th><th className="num">Absent</th><th className="num">Need review</th><th className="num">Late</th></tr></thead>
        <tbody>{d.exams.map((e) => <tr key={e.id} tabIndex={0} onClick={() => setPage({ at: 'exam', id: e.id })} onKeyDown={(k) => k.key === 'Enter' && setPage({ at: 'exam', id: e.id })}><td><b>{e.name}</b></td><td className="when">{dmy(e.date)}</td><td><div className="meter"><i style={{ width: `${pct(e.done, e.listed)}%` }} /></div><em>{pct(e.done, e.listed)}%, {plural(e.done, 'student')}</em></td><td className="num">{n(e.listed)}</td><td className="num">{n(e.missing)}</td><td className="num">{n(e.absent)}</td><td className="num">{n(e.review)}</td><td className="num">{n(e.late)}</td></tr>)}</tbody></table></div>
      <h2>Company by company</h2><p className="hint">Share of listed students who completed each exam. A stronger colour means more students completed it.</p>
      <div className="scroll sheet"><table className="heat"><thead><tr><th>Company</th>{ex.map((e) => <th key={e.id} title={e.name}>{e.name}<small>{dmy(e.date)}</small></th>)}</tr></thead>
        <tbody>{d.companies.map((c) => <tr key={c.name}><th title={c.name}>{c.name}</th>{[...c.cells].reverse().map((x, i) => { const p = pct(x.done, x.n); return <td key={i} title={x.n ? `${x.done} of ${x.n}` : 'Not listed'} style={x.n ? { background: `color-mix(in srgb, #0B7A69 ${8 + p * 0.92}%, var(--card))`, color: p > 48 ? '#fff' : 'var(--ink)' } : null}>{x.n ? `${p}%` : ''}</td>; })}</tr>)}</tbody></table></div>
      <h2>Missed more than one exam</h2>
      {d.repeat.length ? <div className="sheet"><table className="grid"><thead><tr><th>Student</th><th>Login ID</th><th>Phone</th><th>Company</th><th className="num">Missed</th><th>Exams missed</th></tr></thead><tbody>{d.repeat.map((p, i) => <tr key={i}><td><b>{p.name}</b></td><td>{p.usn}</td><td className="when">{p.phone}</td><td className="cut" title={p.company}>{p.company}</td><td className="num">{p.missed.length} of {p.listed}</td><td>{p.missed.map((m) => m.name).join(', ')}</td></tr>)}</tbody></table></div> : <p className="hint">No student has missed more than one of these exams.</p>}
    </>}</section>;
}
