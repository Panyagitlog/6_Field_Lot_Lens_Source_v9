import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CalendarCheck, Database, Plus, FileSpreadsheet, FileArchive, FolderOpen, Search, Check, X, Undo2, Trash2, ArrowLeft, UserX, Radio, ChartColumn, Settings as Gear, Ellipsis, FileText, Share2, SlidersHorizontal, UsersRound, CircleArrowUp, Sun, Moon } from 'lucide-react';
import '@fontsource-variable/inter';
import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import './lotlens-theme.css';
import { et, dmy, ampm, n, plural, Tag, Facts, Viewer, Student, Count } from './ui.jsx';
import { MiniHall, HallScene, DropArt, ClearArt, FilesArt, Confetti, Logo, calm } from './art.jsx';
import { Live } from './live.jsx';
import { FollowUp, ListCheck } from './follow.jsx';
import { Insights } from './insights.jsx';
import { Settings } from './settings.jsx';


function App() {
  const [page, setPageNow] = useState({ at: 'exams' });
  const [note, setNote] = useState(null);
  const [live, setLive] = useState(null), [update, setUpdate] = useState(''), [theme, setTheme] = useState('light');
  const setPage = useCallback((p) => { if (calm() || !document.startViewTransition) return setPageNow(p); document.startViewTransition(() => flushSync(() => setPageNow(p))); }, []);
  const paint = (t) => { document.documentElement.dataset.theme = t; setTheme(t); }; // set first, so drawings pick up the new colours
  const say = useCallback((text, bad) => setNote({ text, bad, k: Date.now() }), []);
  const run = useCallback(async (fn) => { try { return await fn(); } catch (e) { say(e.message, true); } }, [say]);
  useEffect(() => { et.info().then((i) => { setLive(i.live); setUpdate(i.update); paint(i.settings.theme === 'dark' ? 'dark' : 'light'); }); const a = et.onLive(setLive), b = et.onError((m) => say(m, true)), c = et.onNotice((m) => say(m)), d = et.onTheme((t) => paint(t === 'dark' ? 'dark' : 'light')); return () => { a(); b(); c(); d(); }; }, [say]);
  useEffect(() => { if (note && !note.bad) { const t = setTimeout(() => setNote(null), 5000); return () => clearTimeout(t); } }, [note]);
  const flip = () => { const t = theme === 'dark' ? 'light' : 'dark'; paint(t); et.set('theme', t); };
  const ctx = { setPage, say, run, live };
  const nav = [['exams', 'Exams', CalendarCheck], ['insights', 'Insights', ChartColumn], ['students', 'Students', Database], ['settings', 'Settings', Gear]];
  const at = ['exam', 'whatsapp', 'new'].includes(page.at) ? 'exams' : page.at;
  return <div className="app">
    <header className="bar1">
      <button className="brand" onClick={() => setPage({ at: 'exams' })}><Logo /><b>Exam Tracker</b></button>
      <nav className="nav">{nav.map(([k, t, I]) => <button key={k} className={at === k ? 'on' : ''} aria-current={at === k ? 'page' : undefined} onClick={() => setPage({ at: k })}><I size={17} />{t}</button>)}</nav>
      <div className="right">
        {update && <button className="pill new" onClick={() => run(et.showUpdate)}><CircleArrowUp size={16} />Version {update} is available</button>}
        {live && <button className="pill" onClick={() => setPage({ at: 'exam', id: live.examId })}><i />Watching folder, {plural(live.added, 'image')}</button>}
        <button className="round" aria-label={theme === 'dark' ? 'Use light colours' : 'Use dark colours'} title={theme === 'dark' ? 'Light colours' : 'Dark colours'} onClick={flip}>{theme === 'dark' ? <Sun key="s" size={18} /> : <Moon key="m" size={18} />}</button>
      </div>
    </header>
    <main>
      {page.at === 'exams' && <Exams {...ctx} theme={theme} />}
      {page.at === 'new' && <NewExam run={run} cancel={() => setPage({ at: 'exams' })} done={(id) => setPage({ at: 'exam', id, start: 'all' })} />}
      {page.at === 'exam' && <Exam key={page.id} id={page.id} start={page.start} {...ctx} />}
      {page.at === 'whatsapp' && <Live key={page.id} id={page.id} {...ctx} />}
      {page.at === 'insights' && <Insights {...ctx} />}
      {page.at === 'settings' && <Settings {...ctx} />}
      {page.at === 'students' && <Students {...ctx} />}
    </main>
    {note && <div key={note.k} role="status" className={`note ${note.bad ? 'bad' : ''} ${page.at === 'whatsapp' ? 'narrow' : ''}`}>{note.text}<button aria-label="Close message" onClick={() => setNote(null)}><X size={16} /></button></div>}
  </div>;
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function Exams({ setPage, run, say, theme }) {
  const [list, setList] = useState(null), [ready, setReady] = useState(true);
  useEffect(() => { run(et.cards).then((x) => x && setList(x)); run(et.students).then((s) => s && setReady(s.count > 0)); return et.onExam(() => run(et.cards).then((x) => x && setList(x))); }, [run]);
  const team = async () => { const r = await run(et.teamOpen); if (!r) return; say(r.fresh ? `Exam added with ${plural(r.shots, 'screenshot')}` : `Combined: ${plural(r.shots, 'new screenshot')}, ${plural(r.rows + r.decisions, 'newer mark')}`); setPage({ at: 'exam', id: r.id }); };
  if (!list) return null;
  // The exam that matters now: today's or the next one, otherwise the latest
  const day = today(), next = [...list].reverse().find((e) => e.date >= day) || list[0], t = next?.totals, when = !next ? '' : next.date === day ? 'Today' : next.date > day ? `Next exam, ${dmy(next.date)}` : `Latest exam, ${dmy(next.date)}`;
  const go = (id, at = 'exam') => setPage({ at, id });
  return <section className="home">
    <div className="hero"><div className="heroin"><div className="herotext">
      {next ? <><h1>{next.name}</h1><p>{when}</p><div className="count"><span className="big" style={{ padding: 0, color: '#fff' }}><Count v={t.done} /></span><span>of {plural(t.listed, 'student')} done{t.review > 0 && `, ${n(t.review)} to review`}</span></div>
        <div className="track">{[['done', t.done], ['review', t.rowReview], ['absent', t.absent]].map(([k, v]) => v > 0 && <i key={k} className={`k-${k}`} style={{ width: `${(v / t.listed) * 100}%` }} />)}</div>
        <div className="row"><button className="btn gold lg" onClick={() => go(next.id, 'whatsapp')}><Radio size={18} />Go live</button><button className="btn lg" onClick={() => go(next.id)}>Open exam</button></div></>
        : <><h1>Know who finished the exam, while it is happening</h1><p>Students send a screenshot. The app reads it, finds the student and marks them done.</p><div className="row"><button className="btn gold lg" onClick={() => setPage({ at: 'new' })}><Plus size={18} />New exam</button><button className="btn lg" onClick={team}><UsersRound size={18} />Open teammate's file</button></div></>}
    </div><HallScene /></div></div>
    <div className="shelf">{list.length ? <><div className="top"><h2>All exams</h2><div className="row"><button className="btn" onClick={team}><UsersRound size={17} />Open teammate's file</button><button className="btn main" onClick={() => setPage({ at: 'new' })}><Plus size={17} />New exam</button></div></div>
      <div className="cards">{list.map((e, i) => <button key={e.id} className="excard" style={{ animationDelay: `${Math.min(i, 9) * 45}ms` }} onClick={() => go(e.id)}><h3 title={e.name}>{e.name}</h3><small>{dmy(e.date)}, {e.list_name}</small><MiniHall key={theme} hall={e.hall} /><footer><span><b>{n(e.totals.done)}</b> of {n(e.totals.listed)} done</span>{e.totals.pending ? <span>Reading {n(e.totals.pending)}</span> : e.totals.review ? <Tag s="review">{n(e.totals.review)} to review</Tag> : <span>{plural(e.totals.shots, 'screenshot')}</span>}</footer></button>)}</div></>
      : <ol className="first"><li><h2>Import your students</h2><p>Choose the first, second and third year result sheets together. You do this once.</p><button className={`btn ${ready ? '' : 'main'}`} onClick={() => setPage({ at: 'students' })}>{ready ? 'Students imported' : 'Import students'}</button></li><li><h2>Create the exam</h2><p>Choose the Excel list of who is writing on Sunday, or pick a batch.</p></li><li><h2>Add screenshots</h2><p>Drop the WhatsApp ZIP, or open WhatsApp inside the app and go live.</p></li></ol>}</div>
  </section>;
}

function NewExam({ run, cancel, done }) {
  const sunday = useMemo(() => { const d = new Date(); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }, []);
  const [f, setF] = useState({ name: '', date: sunday, start: '', end: '', checkSubject: true }), [book, setBook] = useState(null), [sheet, setSheet] = useState(''), [batches, setBatches] = useState([]), [batch, setBatch] = useState('');
  useEffect(() => { run(et.students).then((s) => setBatches(s?.batches || [])); }, [run]);
  const pick = async () => { const b = await run(et.openList); if (b) { setBook(b); setSheet(b.sheets[0].sheet); setBatch(''); } };
  const chosen = batch !== '' ? batches[+batch] : null, sh = book?.sheets.find((s) => s.sheet === sheet);
  const save = async (e) => { e.preventDefault(); const id = await run(() => et.createExam({ ...f, sheet, batch: chosen })); if (id) done(id); };
  return <form className="pad form" onSubmit={save}>
    <button type="button" className="back" onClick={cancel}><ArrowLeft size={16} />Exams</button>
    <h1>New exam</h1>
    <div className="two"><label>Exam name<input required autoFocus value={f.name} maxLength={120} placeholder="First year batch 15" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label>Exam date<input required type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label></div>
    <Times f={f} setF={setF} />
    <fieldset><legend>Who is writing this exam?</legend>
      <button type="button" className="btn" onClick={pick}><FileSpreadsheet size={17} />{book ? 'Choose another Excel list' : 'Choose Excel list'}</button>
      {book && !chosen && <><label>Sheet in {book.file}<select value={sheet} onChange={(e) => setSheet(e.target.value)}>{book.sheets.map((s) => <option key={s.sheet} value={s.sheet}>{s.sheet} ({plural(s.count, 'student')})</option>)}</select></label>
        <p className="hint">Starts with {sh?.sample.join(', ')}</p></>}
      {batches.length > 0 && <label>Or use a batch from the student database<select value={batch} onChange={(e) => setBatch(e.target.value)}><option value="">Select a batch</option>{batches.map((b, i) => <option key={i} value={i}>{b.sheet} ({plural(b.n, 'student')}, {b.file})</option>)}</select></label>}
    </fieldset>
    <label className="tick"><input type="checkbox" checked={f.checkSubject} onChange={(e) => setF({ ...f, checkSubject: e.target.checked })} /><span>Subject must match the course in the list<small>Turn this off only if the course names in your list are different from the exam portal.</small></span></label>
    <div className="row"><button className="btn main" disabled={!f.name.trim() || !(chosen || sh)}>Create exam</button><button type="button" className="btn" onClick={cancel}>Cancel</button></div>
  </form>;
}

function Times({ f, setF }) {
  return <div className="two even"><label>Start time, if fixed<input type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label><label>End time, if fixed<input type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /><small>Later submissions still count as done, and are flagged as late.</small></label></div>;
}
function EditExam({ e, close, save }) {
  const ref = useRef(), [f, setF] = useState({ name: e.name, date: e.date, start: e.start_time || '', end: e.end_time || '', checkSubject: e.check_subject !== 0 });
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} className="help" onClose={close}><form className="form" onSubmit={(x) => { x.preventDefault(); save(f); }}><h2>Exam settings</h2>
    <label>Exam name<input required value={f.name} maxLength={120} onChange={(x) => setF({ ...f, name: x.target.value })} /></label><label>Exam date<input required type="date" value={f.date} onChange={(x) => setF({ ...f, date: x.target.value })} /></label><Times f={f} setF={setF} />
    <label className="tick"><input type="checkbox" checked={f.checkSubject} onChange={(x) => setF({ ...f, checkSubject: x.target.checked })} /><span>Subject must match the course in the list</span></label>
    <div className="row"><button className="btn main">Save settings</button><button type="button" className="btn" onClick={() => ref.current.close()}>Cancel</button></div></form></dialog>;
}
function More({ items }) {
  const [o, setO] = useState(false), ref = useRef();
  useEffect(() => { if (!o) return; const h = (e) => { if (e.key === 'Escape' || (e.type === 'mousedown' && !ref.current.contains(e.target))) setO(false); }; addEventListener('mousedown', h); addEventListener('keydown', h); return () => { removeEventListener('mousedown', h); removeEventListener('keydown', h); }; }, [o]);
  return <div className="menu" ref={ref}><button className="btn" aria-expanded={o} onClick={() => setO(!o)}><Ellipsis size={17} />More</button>{o && <div>{items.map(([l, s, I, f, off]) => <button key={l} disabled={off} onClick={() => { setO(false); f(); }}><I size={18} /><span>{l}<small>{s}</small></span></button>)}</div>}</div>;
}

const TABS = [['list', 'Exam list'], ['follow', 'Follow up'], ['review', 'Need review'], ['duplicate', 'Duplicates'], ['notlisted', 'Not in list'], ['all', 'All screenshots'], ['check', 'List check']];
function Exam({ id, start, setPage, say, run, live }) {
  const [d, setD] = useState(null), [tab, setTab] = useState(start || 'list'), [who, setWho] = useState(null), [open, setOpen] = useState(null), [busy, setBusy] = useState(false), [over, setOver] = useState(false), [edit, setEdit] = useState(false);
  const load = useCallback(() => run(() => et.exam(id)).then((x) => x && setD(x)), [id, run]);
  useEffect(() => { load(); return et.onExam((x) => x === id && load()); }, [id, load]);
  if (!d) return null;
  const t = d.totals, mine = live?.examId === id;
  const added = (r) => { if (!r) return; const bits = [`${plural(r.added, 'screenshot')} added`]; if (r.repeated) bits.push(`${n(r.repeated)} already here`); if (r.unreadable) bits.push(`${n(r.unreadable)} not an image`); say(bits.join(', ')); load(); };
  const take = async (fn) => { setBusy(true); added(await run(fn)); setBusy(false); };
  const decide = async (sid, what, rid) => { const x = await run(() => et.decide(sid, what, rid)); if (x) setD(x); return x; };
  const counts = { list: t.listRows, follow: t.missing, review: t.review, duplicate: t.duplicate, notlisted: t.notlisted, all: t.shots };
  const report = async () => { const f = await run(() => et.saveReport(id)); if (f) say(`${f} saved`); };
  const pdf = async () => { const f = await run(() => et.savePdf(id)); if (f) say(`${f} saved`); };
  const team = async () => { const f = await run(() => et.teamSave(id)); if (f) say(`${f} saved`); };
  const remove = async () => { if (await run(() => et.deleteExam(id))) setPage({ at: 'exams' }); };
  const shot = open && d.shots.find((s) => s.id === open), finished = t.done > 0 && t.missing + t.rowReview + t.review + t.pending === 0;
  return <section className={`exam ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={(e) => e.currentTarget === e.target && setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const f = [...e.dataTransfer.files]; if (f.length) take(() => et.dropShots(id, f)); }}>
    <header className="examhead">
      <div className="top"><div><button className="goback" aria-label="All exams" onClick={() => setPage({ at: 'exams' })}><ArrowLeft size={18} /></button><div><h1>{d.exam.name}</h1><p>{dmy(d.exam.date)}, {d.exam.list_name}</p></div></div>
        <div className="row"><button className="btn" disabled={busy} onClick={() => take(() => et.chooseShots(id))}><FileArchive size={17} />Add ZIP or images</button>
          {mine && <button className="btn" onClick={() => run(et.liveStop)}><X size={17} />Stop watching</button>}
          <button className="btn gold" onClick={() => setPage({ at: 'whatsapp', id })}><Radio size={17} />Go live</button>
          <button className="btn main" disabled={!t.shots} onClick={report}><FileSpreadsheet size={17} />Save Excel report</button>
          <More items={[['Save PDF summary', 'One page with totals and pending companies', FileText, pdf], ['Save file for a teammate', 'They open it, work on it and send it back', Share2, team], ...(mine ? [] : [['Watch a folder', 'Read new images saved in a folder', FolderOpen, () => run(() => et.liveStart(id))]]), ['Exam settings', 'Name, date, times and subject check', SlidersHorizontal, () => setEdit(true)], ['Delete exam', 'Removes it from this computer', Trash2, remove]]} /></div></div>
      <Progress t={t} busy={busy} />
      <div className="tabs" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}{counts[k] != null && <b className={k === 'review' && t.review ? 'hot' : ''}>{n(counts[k])}</b>}</button>)}</div>
    </header>
    <div className="body" key={tab}>
      {finished && <div className="cheer"><ClearArt /><div><h2>Every student is accounted for</h2><p>Save the Excel report or the PDF summary to finish.</p></div></div>}
      {tab === 'list' && <ListTab d={d} open={setOpen} person={setWho} />}
      {tab === 'follow' && <FollowUp d={d} setD={setD} run={run} say={say} person={setWho} />}
      {tab === 'check' && <ListCheck id={id} run={run} stamp={t.listRows} />}
      {tab === 'review' && <Review d={d} decide={decide} say={say} />}
      {['duplicate', 'notlisted', 'all'].includes(tab) && <ShotTable d={d} rows={tab === 'all' ? d.shots : d.shots.filter((s) => s.status === tab)} open={setOpen} empty={tab === 'all' ? <><DropArt /><h2>Drop the WhatsApp ZIP here</h2><p>Or add images, or open WhatsApp inside the app to receive them live.</p><div className="row"><button className="btn main" onClick={() => take(() => et.chooseShots(id))}><FileArchive size={17} />Add ZIP or images</button><button className="btn" onClick={() => setPage({ at: 'whatsapp', id })}><Radio size={17} />Go live</button></div></> : <><ClearArt /><h2>{tab === 'duplicate' ? 'No duplicate screenshots' : 'Everyone is in the list'}</h2><p>{tab === 'duplicate' ? 'Repeated images will be collected here.' : 'Screenshots from students outside this exam list will appear here.'}</p></>} />}
    </div>
    {over && <div className="drop"><DropArt />Drop to add screenshots</div>}
    {finished && <Confetti />}
    {edit && <EditExam e={d.exam} close={() => setEdit(false)} save={async (f) => { const x = await run(() => et.updateExam(id, f)); if (x) { setD(x); setEdit(false); say('Exam settings saved'); } }} />}
    {who && <Student who={who} d={d} close={() => setWho(null)} />}
    {shot && <Viewer s={shot} d={d} close={() => setOpen(null)} decide={decide} />}
  </section>;
}

function Progress({ t, busy }) {
  const parts = [['done', 'Exam done', t.done, '#22C3AC'], ['review', 'Need review', t.rowReview, '#6FB1F5'], ['absent', 'Absent', t.absent, '#8A9BAC'], ['missing', 'Not received', t.missing, '#F2998A']];
  const L = 2 * Math.PI * 37, all = Math.max(1, t.listed); let at = 0;
  return <div className="progress"><div className="ring"><svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="37" stroke="#0A1B2C" />{parts.slice(0, 3).map(([k, , v, c]) => { const len = (v / all) * L, off = -at; at += len; return <circle key={k} cx="42" cy="42" r="37" stroke={c} strokeDasharray={`${len} ${L}`} strokeDashoffset={off} />; })}</svg><b><Count v={Math.round((t.done / all) * 100)} />%</b></div>
    <dl>{[parts[0], parts[1], parts[3], parts[2]].map(([k, l, v]) => <div key={k}><dt><i className={`k-${k}`} />{l}</dt><dd><Count v={v} /></dd></div>)}<div><dt>Students in list</dt><dd>{n(t.listed)}</dd></div>{t.late > 0 && <div><dt>Late</dt><dd>{n(t.late)}</dd></div>}{t.listDuplicates > 0 && <div><dt>Repeated in list</dt><dd>{n(t.listDuplicates)}</dd></div>}</dl>
    {(t.pending > 0 || busy) && <Reading left={t.pending} />}</div>;
}
/** Shows how many are left and, once the pace is known, about how long. */
function Reading({ left }) {
  const first = useRef(null);
  const now = performance.now();
  if (left && (!first.current || left > first.current.last)) first.current = { n: left, log: [] };
  const f = first.current; if (f && f.last !== left) { f.last = left; f.log.push([now, left]); while (f.log.length > 2 && now - f.log[0][0] > 25000) f.log.shift(); }
  // Pace of the last 25 seconds: the first few images are slower while the readers start
  const done = f ? f.n - left : 0, run = f ? f.log[0][1] - left : 0, sec = done > 14 && run > 4 ? Math.ceil(((now - f.log[0][0]) / run) * left / 1000) : 0;
  return <div className="reading" role="status"><span className="scanbox scan"><i /></span><div style={{ flex: 1 }}><b>{left ? `Reading, ${n(left)} left` : 'Opening files'}</b><small>{!left ? 'Large ZIP files take a moment' : sec > 90 ? `About ${Math.round(sec / 60)} minutes` : sec ? `About ${sec} seconds` : 'Working out the time left'}</small><div className="track"><i style={{ width: `${f ? (done / f.n) * 100 : 0}%` }} /></div></div></div>;
}

function ListTab({ d, open, person }) {
  const [q, setQ] = useState(''), [f, setF] = useState(''), [co, setCo] = useState('');
  const companies = useMemo(() => [...new Set(d.rows.map((r) => r.company).filter(Boolean))].sort(), [d]);
  const rows = useMemo(() => { const s = q.trim().toUpperCase(); return d.rows.filter((r) => (!f || r.status === f) && (!co || r.company === co) && (!s || `${r.name} ${r.usn} ${r.enrol} ${r.phone}`.includes(s))); }, [d, q, f, co]);
  return <><div className="filters"><label className="find"><Search size={16} /><input aria-label="Search students" placeholder="Name, login ID, enrolment or phone" value={q} onChange={(e) => setQ(e.target.value)} /></label>
    <select aria-label="Remark" value={f} onChange={(e) => setF(e.target.value)}><option value="">All remarks</option><option value="done">Exam Done</option><option value="review">Need Review</option><option value="missing">Not Received</option><option value="absent">Absent</option><option value="duplicate">Duplicate Entry</option></select>
    <select aria-label="Company" value={co} onChange={(e) => setCo(e.target.value)}><option value="">All companies</option>{companies.map((c) => <option key={c}>{c}</option>)}</select><span>{plural(rows.length, 'student')}</span></div>
    <table className="grid"><thead><tr><th>Sr</th><th>Student</th><th>Remark</th><th>Submitted</th><th>Login ID</th><th>Company</th><th>Phone</th><th /></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td>{r.sr}</td><td><button className="person" onClick={() => person(r)}>{r.name}</button></td><td><Tag s={r.status}>{r.remark}</Tag>{r.extra > 0 && <small className="extra">+{r.extra} duplicate</small>}{r.dup_of && <small className="extra">same as Sr {r.dup_of}</small>}{r.byHand && <small className="extra">by hand: {r.manual_note}</small>}</td><td className="when">{ampm(r.submitted_time)}{r.timing && <small className="extra warn">{r.timing}</small>}</td><td>{r.usn}</td><td className="cut" title={r.company}>{r.company}</td><td>{r.phone}</td><td>{r.shot_id && <button className="link" onClick={() => open(r.shot_id)}>View</button>}</td></tr>)}</tbody></table></>;
}

function ShotTable({ d, rows, open, empty }) {
  const by = useMemo(() => new Map(d.rows.map((r) => [r.id, r])), [d]);
  if (!rows.length) return <div className="art-none">{empty}</div>;
  return <table className="grid"><thead><tr><th>Name in screenshot</th><th>Remark</th><th>Reason</th><th>Submitted</th><th>Matched student</th><th>File</th><th /></tr></thead>
    <tbody>{rows.map((s) => <tr key={s.id}><td><b>{s.name || 'Not read'}</b></td><td><Tag s={s.status}>{s.remark}</Tag></td><td>{s.reason}</td><td className="when">{dmy(s.date)} {ampm(s.time)}</td><td>{by.get(s.roster_id)?.usn || s.master?.map((m) => m.usn).join(', ')}</td><td className="cut" title={s.orig_name}>{s.orig_name}</td><td><button className="link" onClick={() => open(s.id)}>View</button></td></tr>)}</tbody></table>;
}

function Review({ d, decide, say }) {
  const list = d.shots.filter((s) => s.status === 'review');
  const [at, setAt] = useState(null), [q, setQ] = useState(''), [sel, setSel] = useState(null), [last, setLast] = useState(null);
  const s = list.find((x) => x.id === at) || list[0];
  const by = useMemo(() => new Map(d.rows.map((r) => [r.id, r])), [d]);
  useEffect(() => { setQ(''); setSel(s?.suggestions?.[0]?.id ?? null); }, [s?.id]);
  const act = async (what, rid) => { if (!s) return; const i = list.indexOf(s), nx = list[i + 1] || list[i - 1]; if (await decide(s.id, what, rid)) { setLast(s.id); setAt(nx?.id ?? null); } };
  const undo = async () => { if (await decide(last, null)) { setAt(last); setLast(null); say('Decision undone'); } };
  const ref = useRef(); ref.current = { act, sel, list, s, by };
  useEffect(() => { const h = (e) => { if (/INPUT|SELECT|BUTTON/.test(e.target.tagName)) return; const c = ref.current, i = c.list.indexOf(c.s);
    if (e.key === 'Enter' && c.sel) c.act('assign', c.sel); else if (e.key === 'ArrowDown' && c.list[i + 1]) { e.preventDefault(); setAt(c.list[i + 1].id); } else if (e.key === 'ArrowUp' && c.list[i - 1]) { e.preventDefault(); setAt(c.list[i - 1].id); } };
    addEventListener('keydown', h); return () => removeEventListener('keydown', h); }, []);
  const bar = last && <button className="btn" onClick={undo}><Undo2 size={16} />Undo last decision</button>;
  if (!s) return <div className="art-none"><ClearArt /><h2>Nothing to review</h2><p>Every screenshot read so far was clear.</p>{bar}</div>;
  const text = q.trim().toUpperCase();
  const options = text ? d.rows.filter((r) => r.status !== 'duplicate' && `${r.name} ${r.usn} ${r.phone}`.includes(text)).slice(0, 8) : (s.suggestions || []).map((x) => by.get(x.id)).filter(Boolean);
  return <div className="bench">
    <ol className="queue">{list.map((x) => <li key={x.id}><button className={x === s ? 'on' : ''} onClick={() => setAt(x.id)}><b>{x.name || x.orig_name}</b><small>{x.reason}</small></button></li>)}</ol>
    <a className="paper"><img src={`shot://i/${s.id}`} alt={`Screenshot ${s.orig_name}`} /></a>
    <div className="judge"><h2>{s.reason}</h2><Facts s={s} r={by.get(sel)} exam={d.exam} />
      <label className="find"><Search size={16} /><input aria-label="Find another student" placeholder="Find another student in this list" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <div className="picks" role="radiogroup" aria-label="Student">{options.map((r) => <label key={r.id} className={sel === r.id ? 'on' : ''}><input type="radio" name="pick" checked={sel === r.id} onChange={() => setSel(r.id)} /><span><b>{r.name}</b><small>{[r.usn, r.company, r.phone].filter(Boolean).join(', ')}</small></span><Tag s={r.status}>{r.remark}</Tag></label>)}
        {!options.length && <p className="hint">No similar name. Search by name, login ID or phone.</p>}</div>
      <div className="row"><button className="btn main" disabled={!sel} onClick={() => act('assign', sel)}><Check size={17} />Confirm this student</button><button className="btn" onClick={() => act('notlisted')}><UserX size={16} />Not in list</button><button className="btn" onClick={() => act('ignore')}><X size={16} />Ignore image</button>{bar}</div>
      <p className="hint">Enter confirms. Up and Down move between screenshots.</p></div>
  </div>;
}

function Students({ run, say }) {
  const [d, setD] = useState(null), [busy, setBusy] = useState(false), [sure, setSure] = useState(false);
  const load = useCallback(() => run(et.students).then((x) => x && setD(x)), [run]);
  useEffect(() => { load(); }, [load]);
  const add = async () => { setBusy(true); const r = await run(et.importStudents); setBusy(false); if (r?.length) say(`${plural(r.length, 'file')} imported`); load(); };
  if (!d) return null;
  return <section className="pad"><header className="top"><div><h1>Students</h1><p>{plural(d.count, 'student')} with a login ID</p></div><button className="btn main" disabled={busy} onClick={add}><FileSpreadsheet size={17} />{busy ? 'Importing' : 'Import result sheets'}</button></header>
    <p className="lead">Used to fill in missing details and to recognise students who are not in a Sunday list. Passwords and Aadhaar numbers are never copied from your sheets. Importing a file with the same name replaces it.</p>
    {d.batches.length ? <><div className="sheet"><table className="grid"><thead><tr><th>Batch</th><th>Year</th><th>File</th><th className="num">Rows</th></tr></thead><tbody>{d.batches.map((b, i) => <tr key={i}><td><b>{b.sheet}</b></td><td>{b.year || ''}</td><td>{b.file}</td><td className="num">{n(b.n)}</td></tr>)}</tbody></table></div>
      <div className="row foot">{sure ? <><span>Remove all students? Your exams stay.</span><button className="btn danger" onClick={async () => { await run(et.clearStudents); setSure(false); load(); }}>Remove students</button><button className="btn" onClick={() => setSure(false)}>Keep</button></> : <button className="btn" onClick={() => setSure(true)}><Trash2 size={16} />Remove all students</button>}</div></>
      : <div className="art-none"><FilesArt /><h2>No students yet</h2><p>Import your first, second and third year result sheets. You can choose all three together.</p></div>}</section>;
}
createRoot(document.getElementById('root')).render(<App />);
