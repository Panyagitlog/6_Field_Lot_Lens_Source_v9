import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Search, Users, CircleCheckBig, Hourglass, ScanSearch, Copy, FileSpreadsheet, FolderSync, X, Plus, RefreshCw, Columns2, MessageCircle, LayoutDashboard, Smartphone, WifiOff, ScanLine, Building2, Clock3, Images, Download, Ban, LogOut, Maximize } from 'lucide-react';
import { et, ampm, dmy, n, plural, Tag, Viewer, Student, Count } from './ui.jsx';

/** Two quiet tones: rising for Exam Done, falling when a person must look. Nothing plays for what was already there. */
function useSound(d) {
  const seen = useRef(null), on = useRef(true), ctx = useRef(null);
  useEffect(() => { et.info().then((i) => { on.current = i.settings.sound !== 'off'; }); return () => ctx.current?.close(); }, []);
  useEffect(() => {
    if (!d) return;
    const now = new Map(d.shots.map((s) => [s.id, s.status])), old = seen.current; seen.current = now;
    if (!old || !on.current) return;
    const news = d.shots.filter((s) => s.status !== 'pending' && (!old.has(s.id) || old.get(s.id) === 'pending'));
    if (!news.length) return;
    const c = (ctx.current ||= new AudioContext()), notes = news.some((s) => s.status === 'review') ? [520, 390] : news.some((s) => s.status === 'done') ? [660, 880] : [];
    notes.forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * 0.13; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.24); });
  }, [d]);
}

export function Live({ id, setPage, live, run, say }) {
  const [d, setD] = useState(null), [mode, setMode] = useState('both'), [wa, setWa] = useState(null);
  const [who, setWho] = useState(null), [open, setOpen] = useState(null), [help, setHelp] = useState(false), [only, setOnly] = useState(''), [finding, setFinding] = useState(false);
  const load = useCallback(() => run(() => et.exam(id)).then((x) => x && setD(x)), [id, run]);
  useEffect(() => { load(); const a = et.onExam((x) => x === id && load()), b = et.onWa(setWa); return () => { a(); b(); }; }, [id, load]);
  useSound(d);
  const newest = wa?.recent?.[0];
  useEffect(() => { if (newest && !newest.added) say(newest.repeated ? `${newest.name} is already in this exam` : `${newest.name} is not a screenshot`); }, [newest?.k]);
  if (!d) return null;
  const t = d.totals, mine = live?.examId === id, shot = open && d.shots.find((s) => s.id === open), covered = !!(who || shot || help || finding);
  const back = (start) => setPage({ at: 'exam', id, start });
  const decide = async (sid, what, rid) => { const x = await run(() => et.decide(sid, what, rid)); if (x) setD(x); return x; };
  const report = async () => { const f = await run(() => et.saveReport(id)); if (f) say(`${f} saved`); };
  return <section className={`live ${mode}`}>
    <header className="livehead">
      <button className="ghost" aria-label="Back to exam" onClick={() => back()}><ArrowLeft size={18} /></button>
      <div className="title"><h1>{d.exam.name}</h1><p><i className="beat" />Live, {dmy(d.exam.date)}</p></div>
      <Finder d={d} person={setWho} shot={setOpen} busy={setFinding} />
      <div className="switch" role="group" aria-label="Screen layout">{[['both', 'Both', Columns2], ['wa', 'WhatsApp', MessageCircle], ['board', 'Dashboard', LayoutDashboard]].map(([k, l, I]) => <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}><I size={16} />{l}{k === 'wa' && wa?.unread > 0 && <b>{wa.unread}</b>}</button>)}</div>
      <button className="ghost" onClick={() => (mine ? run(et.liveStop) : setHelp(true))}><FolderSync size={17} />{mine ? 'Stop folder' : 'Auto from phone'}</button>
      <button className="ghost" aria-label="Full screen" title="Full screen, for a projector or TV" onClick={() => run(et.full).then((on) => on && setMode('board'))}><Maximize size={17} /></button>
      <button className="btn main" disabled={!t.shots} onClick={report}><FileSpreadsheet size={17} />Save report</button>
    </header>
    <div className="stage">
      {mode !== 'wa' && <Board d={d} person={setWho} shot={setOpen} review={() => back('review')} only={only} setOnly={setOnly} />}
      {mode !== 'board' && <WhatsApp id={id} d={d} wa={wa} setWa={setWa} covered={covered} run={run} mode={mode} />}
    </div>
    {who && <Student key={who.usn || who.id} who={who} d={d} close={() => setWho(null)} />}
    {shot && <Viewer s={shot} d={d} close={() => setOpen(null)} decide={decide} />}
    {help && <PhoneHelp close={() => setHelp(false)} go={async () => { setHelp(false); const x = await run(() => et.liveStart(id)); if (x?.examId === id) say('Watching the folder for new screenshots'); }} />}
  </section>;
}

function Finder({ d, person, shot, busy }) {
  const [q, setQ] = useState(''), [other, setOther] = useState([]), ref = useRef(), text = q.trim().toUpperCase();
  useEffect(() => { if (text.length < 2) return setOther([]); let on = true; const k = setTimeout(() => et.searchStudents(text).then((r) => on && setOther(r), () => {}), 180); return () => { on = false; clearTimeout(k); }; }, [text]);
  useEffect(() => { const h = (e) => !ref.current?.contains(e.target) && setQ(''); addEventListener('mousedown', h); return () => removeEventListener('mousedown', h); }, []);
  useEffect(() => busy(text.length > 1), [text.length > 1]);
  const listed = text.length > 1 ? d.rows.filter((r) => `${r.name} ${r.usn} ${r.enrol} ${r.phone} ${r.company}`.toUpperCase().includes(text)).slice(0, 7) : [];
  const shots = text.length > 1 ? d.shots.filter((s) => `${s.name} ${s.subject} ${ampm(s.time)} ${s.orig_name} ${s.grp || ''} ${s.sender || ''}`.toUpperCase().includes(text)).slice(-5).reverse() : [];
  const inList = new Set(d.rows.map((r) => r.usn)), rest = other.filter((o) => !inList.has(o.usn)).slice(0, 4);
  const pick = (f) => { setQ(''); f(); };
  return <div className="finder" ref={ref} onKeyDown={(e) => e.key === 'Escape' && setQ('')}><Search size={16} /><input aria-label="Search students and screenshots" placeholder="Search student or screenshot text" value={q} onChange={(e) => setQ(e.target.value)} />
    {text.length > 1 && <div className="found">
      {listed.length > 0 && <><h3>In this exam</h3>{listed.map((r) => <button key={r.id} onClick={() => pick(() => person(r))}><span><b>{r.name}</b><small>{r.usn}</small></span><Tag s={r.status}>{r.remark}</Tag></button>)}</>}
      {shots.length > 0 && <><h3>Text read from screenshots</h3>{shots.map((s) => <button key={s.id} onClick={() => pick(() => shot(s.id))}><span><b>{s.name || s.orig_name}</b><small>{[ampm(s.time), s.grp, s.reason].filter(Boolean).join(', ')}</small></span><Tag s={s.status}>{s.remark}</Tag></button>)}</>}
      {rest.length > 0 && <><h3>Database only, not in this exam</h3>{rest.map((r) => <button key={r.usn + r.name} onClick={() => pick(() => person(r))}><span><b>{r.name}</b><small>{r.usn || r.enrol}</small></span></button>)}</>}
      {!listed.length && !shots.length && !rest.length && <p>No student or screenshot matches "{q}".</p>}</div>}</div>;
}

function Board({ d, person, shot, review, only, setOnly }) {
  const t = d.totals, pct = t.listed ? Math.round((t.done / t.listed) * 100) : 0;
  const facts = [['listed', 'Total students', t.listed, Users, ''], ['done', 'Exam done', t.done, CircleCheckBig, `${pct}% of the list`], ['missing', 'Remaining', t.missing, Hourglass, t.absent ? `${n(t.absent)} more absent` : 'No screenshot yet'], ['review', 'Need review', t.review, ScanSearch, t.review ? 'Open and decide' : 'All clear'], ['duplicate', 'Duplicates', t.duplicate, Copy, 'Extra screenshots']];
  return <div className="board">
    <div className="kpis">{facts.map(([k, l, v, I, sub]) => { const on = only === k, C = k === 'listed' || k === 'duplicate' ? 'div' : 'button'; return <C key={k} className={`kpi ${k} ${on ? 'on' : ''}`} {...(C === 'button' ? (k === 'review' ? { onClick: review } : { 'aria-pressed': on, onClick: () => setOnly(on ? '' : k) }) : {})}><I size={19} /><strong><Count v={v} /></strong><span>{l}</span><small>{sub}</small></C>; })}</div>
    <Latest d={d} shot={shot} person={person} />
    <Hall d={d} person={person} only={only} />
    <div className="pair"><Feed d={d} shot={shot} /><div className="stack"><Timeline d={d} /><Companies d={d} /></div></div>
  </div>;
}

function Latest({ d, shot, person }) {
  // During a large batch, show the newest finished one instead of waiting on the last
  const s = (t(d) > 2 && d.shots.findLast((x) => x.status !== 'pending')) || d.shots[d.shots.length - 1], r = s && d.rows.find((x) => x.id === s.roster_id);
  if (!s) return <div className="latest wait"><WaitArt /><div><h2>Waiting for the first screenshot</h2><p>Open a group in WhatsApp and download a student's image. It appears here and is checked against the exam list.</p></div></div>;
  const busy = s.status === 'pending';
  return <div className={`latest ${s.status}`} key={s.id}>
    <button className={`phone ${busy ? 'scan' : ''}`} aria-label="Open screenshot" onClick={() => shot(s.id)}><img src={`shot://i/${s.id}`} alt="" /><i /></button>
    <div className="info"><small>{busy ? 'Reading new screenshot' : 'Latest screenshot'}{s.grp && `, ${s.grp}`}</small><h2>{busy ? 'Checking' : s.name || 'Name not read'}{busy && <span className="dots"><i /><i /><i /></span>}</h2>
      {!busy && <><p className="row"><Tag s={s.status}>{s.remark}</Tag><span>{s.reason}</span></p>
        <dl><div><dt>Submitted</dt><dd>{s.date ? `${dmy(s.date)} ${ampm(s.time)}` : 'Not read'}</dd></div><div><dt>Login ID</dt><dd>{r?.usn || s.master?.[0]?.usn || 'No match yet'}</dd></div><div><dt>Company</dt><dd>{r?.company || 'Not known'}</dd></div></dl>
        {(r || s.master?.[0]) && <button className="ghost" onClick={() => person(r || s.master[0])}><Users size={16} />Show all student records</button>}</>}</div>
    {t(d) > 2 && <span className="queueing"><ScanLine size={15} />{n(t(d))} waiting</span>}
  </div>;
}
const t = (d) => d.totals.pending;

/** One desk per listed student. A desk lights up when that student's exam is confirmed. */
function Hall({ d, person, only }) {
  const [at, setAt] = useState(null), old = useRef(new Map()), [fresh, setFresh] = useState(new Set());
  const rows = useMemo(() => d.rows.filter((r) => r.status !== 'duplicate'), [d]);
  useEffect(() => { const hit = new Set(); if (old.current.size) for (const r of rows) if (old.current.get(r.id) !== r.status) hit.add(r.id); old.current = new Map(rows.map((r) => [r.id, r.status])); if (hit.size) { setFresh(hit); const k = setTimeout(() => setFresh(new Set()), 1800); return () => clearTimeout(k); } }, [rows]);
  const find = (e) => { const i = e.target.dataset?.i; return i == null ? null : rows[+i]; };
  return <section className="panel hall"><header><h3>Exam hall</h3><p aria-live="off">{at ? <><b>{at.name}</b> {at.remark}</> : 'Each desk is one student. Point at a desk to see who.'}</p></header>
    <div className={`desks ${only ? 'dim' : ''}`} onMouseOver={(e) => setAt(find(e))} onMouseLeave={() => setAt(null)} onClick={(e) => { const r = find(e); if (r) person(r); }}>{rows.map((r, i) => <i key={r.id} data-i={i} className={`${r.status} ${fresh.has(r.id) ? 'fresh' : ''} ${only === r.status ? 'pick' : ''}`} />)}</div>
    <footer>{[['done', 'Exam done'], ['review', 'Need review'], ['missing', 'No screenshot yet'], ['absent', 'Absent']].map(([k, l]) => <span key={k}><i className={k} />{l}</span>)}</footer></section>;
}

function Feed({ d, shot }) {
  const list = d.shots.slice(-40).reverse();
  return <section className="panel feed"><header><h3><Images size={16} />New screenshots</h3><p>{n(d.shots.length)} received</p></header>
    {list.length ? <ol>{list.map((s) => <li key={s.id}><button onClick={() => shot(s.id)}><span className={`mini ${s.status === 'pending' ? 'scan' : ''}`}><img loading="lazy" src={`shot://i/${s.id}`} alt="" /><i /></span><span><b>{s.status === 'pending' ? 'Reading' : s.name || 'Name not read'}</b><small>{[s.time && ampm(s.time), s.grp].filter(Boolean).join(', ') || s.orig_name}</small></span><Tag s={s.status}>{s.remark}</Tag></button></li>)}</ol> : <p className="quiet">Screenshots will be listed here, newest first.</p>}</section>;
}

function Timeline({ d }) {
  const bars = useMemo(() => {
    const m = new Map();
    for (const r of d.rows) if (r.status === 'done' && r.submitted_time) { const [h, x] = r.submitted_time.split(':').map(Number), k = Math.floor((h * 60 + x) / 15); m.set(k, (m.get(k) || 0) + 1); }
    if (!m.size) return [];
    let a = Math.min(...m.keys()), b = Math.max(...m.keys()); while (b - a < 7) { b++; if (b - a < 7) a--; }
    return Array.from({ length: Math.min(b - a + 1, 48) }, (_, i) => { const k = a + i; return { k, v: m.get(k) || 0, at: ampm(`${String(Math.floor(k / 4)).padStart(2, '0')}:${String((k % 4) * 15).padStart(2, '0')}`) }; });
  }, [d]);
  const max = Math.max(1, ...bars.map((b) => b.v)), top = bars.find((b) => b.v === max);
  return <section className="panel"><header><h3><Clock3 size={16} />Submissions by time</h3>{top && <p>Busiest from {top.at}: {n(max)}</p>}</header>
    {bars.length ? <><div className="bars" role="img" aria-label={`Submissions every 15 minutes, highest ${max}`}>{bars.map((b) => <span key={b.k} title={`${b.at}: ${plural(b.v, 'student')}`}><i style={{ height: `${(b.v / max) * 100}%` }} /></span>)}</div><div className="axis"><span>{bars[0].at}</span><span>{bars[bars.length - 1].at}</span></div></> : <p className="quiet">Shows when students finish, in 15 minute steps.</p>}</section>;
}

function Companies({ d }) {
  const list = useMemo(() => { const m = new Map(); for (const r of d.rows) if (r.status !== 'duplicate') { const k = r.company || 'Company not given', x = m.get(k) || { k, all: 0, done: 0, left: 0 }; x.all++; if (r.status === 'done') x.done++; if (r.status === 'missing') x.left++; m.set(k, x); } return [...m.values()].sort((a, b) => b.left - a.left || b.all - a.all).slice(0, 6); }, [d]);
  return <section className="panel"><header><h3><Building2 size={16} />Most students remaining</h3></header><ul className="cos">{list.map((c) => <li key={c.k}><span title={c.k}>{c.k}</span><em>{c.done} of {c.all} done</em><div><i style={{ width: `${(c.done / c.all) * 100}%` }} /></div></li>)}</ul></section>;
}

const tidy = (x) => String(x || '').replace(/\s+/g, ' ').trim();
function WhatsApp({ id, d, wa, setWa, covered, run, mode }) {
  const box = useRef(), [adding, setAdding] = useState(false), [text, setText] = useState(''), [all, setAll] = useState(null), [q, setQ] = useState('');
  const ready = wa?.status === 'ready', groups = wa?.groups || [], chat = tidy(wa?.chat), known = groups.some((g) => tidy(g) === chat);
  const active = (g) => (chat ? tidy(g) === chat : wa?.manual === g);
  useLayoutEffect(() => {
    if (covered) { et.waHide(); return; }
    const put = () => { const r = box.current?.getBoundingClientRect(); if (r) run(() => et.waShow(id, { x: r.x, y: r.y, width: r.width, height: r.height })).then((x) => x && setWa(x)); };
    put(); const o = new ResizeObserver(put); o.observe(box.current); addEventListener('resize', put);
    return () => { o.disconnect(); removeEventListener('resize', put); et.waHide(); };
  }, [id, covered, mode, run]);
  const set = async (g, on) => { const x = await run(() => et.waGroup(id, g, on)); if (x) setWa(x); return x; };
  const save = async (e) => { e.preventDefault(); for (const g of text.split('\n').filter((x) => x.trim())) if (!(await set(g, true))) return; setText(''); };
  // The group list of WhatsApp itself: choose with a tick instead of typing names exactly.
  const pick = async () => { const open = !adding; setAdding(open); if (open && !all) { const l = await run(et.waList); if (l) setAll(l); } };
  const track = () => run(() => et.waTrack(id, !wa?.track)).then((x) => x && setWa(x));
  const shown = (all || []).filter((g) => !q || g.toLowerCase().includes(q.toLowerCase()));
  return <aside className="wapane">
    <div className="gbar"><div className="chips" aria-label="Selected groups">{groups.map((g) => <span key={g} className={active(g) ? 'on' : ''}><button aria-pressed={active(g)} title={chat ? 'Open this group in WhatsApp below' : 'Save images under this group'} onClick={() => !chat && run(() => et.waManual(g)).then((x) => x && setWa(x))}><MessageCircle size={14} />{g}<em>{n(d.shots.filter((s) => s.grp === g).length)}</em></button><button aria-label={`Remove ${g}`} onClick={() => set(g, false)}><X size={13} /></button></span>)}
      <button className="add" disabled={!ready} onClick={pick}><Plus size={15} />Choose groups</button></div>
      {adding && <div className="gpick">
        <input autoFocus type="search" aria-label="Find a group" placeholder="Find a group" value={q} onChange={(e) => setQ(e.target.value)} />
        {!all ? <p className="muted">Reading your WhatsApp groups…</p> : <ul>{shown.map((g) => { const on = groups.some((x) => tidy(x) === tidy(g)); return <li key={g}><label><input type="checkbox" checked={on} onChange={() => set(g, !on)} />{g}</label></li>; })}{!shown.length && <li className="muted">No group found.</li>}</ul>}
        <div className="row"><button className="ghost" onClick={() => run(et.waList).then((l) => l && setAll(l))}><RefreshCw size={14} />Read again</button><button className="btn main" onClick={() => setAdding(false)}>Done</button></div>
        <form onSubmit={save}><input aria-label="Group name" placeholder="Or type a group name exactly" value={text} onChange={(e) => setText(e.target.value)} /><button className="ghost" disabled={!text.trim()}>Add</button></form>
      </div>}
      <div className={`trackbar ${wa?.track ? 'on' : ''}`}>
        <button className={wa?.track ? 'btn' : 'btn main'} disabled={!ready || !groups.length} onClick={track}>{wa?.track ? 'Stop tracking' : 'Start tracking'}</button>
        <span>{wa?.track ? <>Tracking {groups.length} group{groups.length === 1 ? '' : 's'}: new screenshots are taken and read by themselves{wa.scanned ? ` · checked ${new Date(wa.scanned).toLocaleTimeString('en-GB')}` : ''}{wa.taken ? ` · ${wa.taken} taken` : ''}</> : groups.length ? 'Start tracking to take new screenshots from these groups automatically.' : 'Choose the exam groups first.'}</span>
      </div>
      <div className={`now ${chat ? (known ? 'ok' : 'no') : ''}`}>{chat ? known ? <><Download size={15} /><span><b>{chat}</b> is selected. Images you download here are checked at once.</span></> : <><Ban size={15} /><span><b>{chat}</b> is not selected, so its images are refused.</span><button className="ghost" onClick={() => set(chat, true)}><Plus size={15} />Select this group</button></> : <><MessageCircle size={15} /><span>{groups.length ? 'Open a selected group in WhatsApp. If its name is not detected, click the group above.' : 'Open an exam group in WhatsApp, then select it here.'}</span></>}</div></div>
    <div className="wabox" ref={box}>{wa?.status === 'failed' ? <div><WifiOff size={34} /><h2>WhatsApp Web did not open</h2><p>Check the internet connection, then try again.</p><button className="btn" onClick={() => run(et.waReload)}><RefreshCw size={16} />Try again</button></div> : !ready && <div><WaitArt /><h2>Opening WhatsApp Web</h2><p>The first time, scan the QR code with your phone.</p></div>}</div>
    <footer className="wafoot"><button onClick={() => run(et.waReload)}><RefreshCw size={14} />Reload</button><button onClick={() => run(et.waSignOut)}><LogOut size={14} />Sign out of WhatsApp</button></footer>
  </aside>;
}

function PhoneHelp({ close, go }) {
  const ref = useRef(); useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} className="help" onClose={close}><div><header className="top"><h2>Receive screenshots without clicking</h2><button className="icon" aria-label="Close" onClick={() => ref.current.close()}><X size={18} /></button></header>
    <p>An Android phone can save images from chosen groups by itself. Sync that folder to this computer and the app reads every new image.</p>
    <ol><li>In WhatsApp on the phone, turn on automatic photo download.</li><li>In each exam group, open the group info and turn media visibility on. Turn it off in other chats.</li><li>Sync the phone's WhatsApp Images folder to this computer with a folder sync app.</li><li>Choose the synced folder here.</li></ol>
    <button className="btn main" onClick={go}><Smartphone size={17} />Choose synced folder</button></div></dialog>;
}

function WaitArt() {
  return <svg className="waitart" viewBox="0 0 170 120" aria-hidden="true"><path className="route" d="M62 62C84 24 104 96 126 58" fill="none" stroke="#3DDBC5" strokeWidth="2.500" strokeDasharray="5 7" /><g className="float"><rect x="16" y="14" width="50" height="92" rx="9" fill="#1D4568" stroke="#6F9CC2" strokeWidth="2" /><rect x="24" y="28" width="34" height="8" rx="3" fill="#6F9CC2" /><circle cx="41" cy="54" r="11" fill="#16A394" /><path d="M35.500 54l4 4 7-8" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" /><rect x="26" y="75" width="30" height="5" rx="2.500" fill="#6F9CC2" /><rect x="26" y="85" width="21" height="5" rx="2.500" fill="#48719A" /></g><rect x="110" y="34" width="50" height="58" rx="6" fill="#1D4568" stroke="#6F9CC2" strokeWidth="2" />{[47, 61, 75].map((y, i) => <g key={y}><circle className={`pop p${i}`} cx="121" cy={y} r="4.500" fill="#3DDBC5" /><rect x="131" y={y - 3} width="21" height="6" rx="3" fill="#48719A" /></g>)}</svg>;
}
