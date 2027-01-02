import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { BarChart3, Check, ClipboardCheck, Files, History, Mail, Send } from 'lucide-react';
import type { MailApp } from './lib/apps';
import { indexPdfFilename, mapLimit, sha256Hex, sleep, type DocumentRecord, type Student } from './lib/bulk-engine';
import { parseCsv, toStudents } from './lib/table';
import { acceptKey, check, type Check as CheckKind, type Context } from './lib/validate';
import { launch, lookups, rpc, useCampaign, usePump, type Campaign, type Draft, type Row, type Server } from './lib/server';
import { sendBasic } from './lib/legacy';
import { placeholders } from '../../../supabase/functions/_shared/mail-template';
import { FilesStep } from './steps/FilesStep';
import { MatchStep } from './steps/MatchStep';
import { MessageStep, defaults, type Message } from './steps/MessageStep';
import { SendStep } from './steps/SendStep';
import { TrackStep } from './steps/TrackStep';
import { HistoryStep } from './steps/HistoryStep';
import { useTools } from './steps/dialog';
import { n, plural } from './steps/parts';

export type Step = 'files' | 'match' | 'message' | 'send' | 'track' | 'history';
const STEPS: [Step, string, typeof Mail][] = [['files', 'Files', Files], ['match', 'Match & Validate', ClipboardCheck], ['message', 'Message', Mail], ['send', 'Send', Send], ['track', 'Live report', BarChart3], ['history', 'History', History]];

export function Workspace({ app, server, visible, onBusy }: { app: MailApp; server: Server; visible: boolean; onBusy: (busy: boolean) => void }) {
  const full = server.mode === 'full';
  const { ask, toast } = useTools();
  const [step, setStep] = useState<Step>('files');
  const [register, setRegister] = useState<File | null>(null), [pasted, setPasted] = useState('');
  const [pdfs, setPdfs] = useState<File[]>([]);
  const [students, setStudents] = useState<Student[]>([]), [columns, setColumns] = useState<string[]>([]), [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [context, setContext] = useState<Context>({}), [accepted, setAccepted] = useState<Set<string>>(new Set()), [checkNote, setCheckNote] = useState('');
  const [message, setMessage] = useState<Message>(() => defaults(app));
  const [work, setWork] = useState<{ text: string; done: number; total: number } | null>(null), [problem, setProblem] = useState(''), [visited, setVisited] = useState(false);
  const [campaignId, setCampaignId] = useState(''), [list, setList] = useState<Campaign[]>([]), [listError, setListError] = useState('');
  const [basic, setBasic] = useState<{ name: string; rows: Row[]; running: boolean; stage: string; error: string } | null>(null);
  const draft = useRef<Draft>({ saved: new Set() }), running = useRef(false);

  const template = full ? `${message.subject}\n${message.body}` : '';
  const known = useMemo(() => new Set(['student name', 'email', app.identifier.toLowerCase(), ...columns.map(c => c.toLowerCase().replace(/\s+/g, ' '))]), [columns, app]);
  const unknownFields = useMemo(() => columns.length ? placeholders(template).filter(p => !known.has(p)) : [], [template, known, columns]);
  const rows = useMemo(() => check(students, documents, app, { ...context, accepted, template: unknownFields.length ? '' : template }), [students, documents, app, context, accepted, template, unknownFields]);
  const ready = useMemo(() => rows.filter(r => r.status === 'matched').length, [rows]);
  const unused = useMemo(() => { const ids = new Set(students.map(s => s.enrollmentNo.trim().toUpperCase())); return documents.filter(d => !ids.has(d.enrollmentNo)).map(d => d.fileName); }, [students, documents]);
  const files = useMemo(() => new Map(pdfs.map(f => [f.name, f])), [pdfs]);

  const live = useCampaign(app.id, campaignId, visible && (step === 'track' || step === 'send'));
  const refreshList = useCallback(async () => {
    if (!full) return;
    try {
      const next = await rpc<Campaign[]>('mail_studio_summaries', { p_app: app.id });
      setList(next); setListError('');
      setCampaignId(id => id || next.find(c => c.status === 'running' || c.status === 'paused')?.id || '');
    } catch (e) { setListError((e as Error).message); }
  }, [full, app.id]);
  useEffect(() => { void refreshList(); }, [refreshList]);
  useEffect(() => { if (visible && step === 'history') void refreshList(); }, [visible, step, refreshList]);
  // Keep sending even while another campaign or step is on screen.
  const sendingNow = full && (live.campaign?.status === 'running' || list.some(c => c.status === 'running'));
  // After a stop, letters already in flight still need their final result recorded.
  const settling = full && live.campaign?.status === 'stopped' && !!live.campaign.counts.sending;
  const pumpProblem = usePump(sendingNow || settling, () => { void live.refresh(); if (live.campaign?.status !== 'running') void refreshList(); });
  const status = live.campaign?.status;
  useEffect(() => { if (status) void refreshList(); }, [status, refreshList]);

  const locked = !!work || !!basic?.running;
  useEffect(() => { onBusy(locked); }, [locked, onBusy]);
  useEffect(() => {
    if (!locked) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [locked]);

  // New input makes an unfinished upload meaningless.
  const forget = () => { draft.current = { saved: new Set() }; };
  const clearChecks = () => { setStudents([]); setDocuments([]); setColumns([]); setContext({}); setAccepted(new Set()); setCheckNote(''); forget(); };
  const look = async (people: Student[]) => {
    if (!full) { setContext({}); return; }
    setWork({ text: 'Checking mail domains and earlier campaigns', done: 0, total: 0 });
    try { const { unverified, ...found } = await lookups(app, people); setContext(found); setCheckNote(unverified ? `${unverified} email domain${unverified === 1 ? '' : 's'} could not be looked up, so those addresses are not confirmed.` : ''); }
    catch (e) { setContext({}); setCheckNote(`Domain, earlier-bounce and already-sent checks did not run: ${(e as Error).message}`); }
  };
  const runCheck = async () => {
    if (running.current) return;
    running.current = true; setProblem(''); clearChecks();
    try {
      setWork({ text: 'Reading the student list', done: 0, total: 0 });
      let cells: string[][];
      if (!register) cells = parseCsv(pasted);
      else if (/\.(xlsx|xls|xlsb|xlsm|ods)$/i.test(register.name)) {
        const { readTable } = await import('../../../src/features/accelerate/table.js');
        const book = readTable(XLSX, await register.arrayBuffer(), register.name, { type: 'array' });
        cells = (XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: false, defval: '' }) as unknown[][]).map(r => r.map(c => String(c ?? '').trim()));
      } else cells = parseCsv(await register.text());
      const found = toStudents(cells, app);
      if (found.error) throw new Error(found.error);
      let done = 0;
      const indexed = await mapLimit(pdfs, 4, async file => {
        const record = indexPdfFilename(file.name, file.size, app.id);
        try { if (!record.error) { record.sha256 = await sha256Hex(await file.arrayBuffer()); if (await file.slice(0, 5).text() !== '%PDF-') record.error = 'This file is not a valid PDF'; } }
        catch { record.error = 'The file could not be read'; }
        if (++done % 50 === 0 || done === pdfs.length) { setWork({ text: 'Reading PDFs', done, total: pdfs.length }); await sleep(0); }
        return record;
      });
      await look(found.students);
      setStudents(found.students); setColumns(found.columns); setDocuments(indexed); setStep('match');
    } catch (e) { setProblem((e as Error).message); }
    finally { setWork(null); running.current = false; }
  };

  const fixEmails = (changes: Map<number, string>) => { forget(); toast(`${plural(changes.size, 'address', 'addresses')} updated`); setStudents(s => s.map((x, i) => changes.has(i + 1) ? { ...x, email: changes.get(i + 1)! } : x)); };
  const recheck = async () => { try { await look(students); } finally { setWork(null); } };
  const accept = (items: number[], kind: CheckKind) => { forget(); setAccepted(a => new Set([...a, ...items.map(i => acceptKey(i, kind))])); };
  const allow = async (row: number, email: string) => {
    if (!await ask({ title: 'Allow this address again?', body: `${email} bounced or was marked as spam before. Repeated bounces harm delivery for everyone.`, yes: 'Allow again' })) return;
    try { await rpc('mail_studio_unsuppress', { p_email: email.toLowerCase() }); forget(); setContext(c => { const next = new Map(c.suppressed); next.delete(email.toLowerCase()); return { ...c, suppressed: next }; }); }
    catch (e) { setCheckNote((e as Error).message); }
  };
  const changeMessage = (m: Message) => { forget(); setMessage(m); };

  const start = async (name: string) => {
    if (running.current) return;
    running.current = true; setProblem('');
    try {
      if (full) {
        setWork({ text: 'Uploading. Nothing is emailed until every PDF is saved', done: draft.current.saved.size, total: rows.length });
        const id = await launch(app, draft.current, rows, files, { name, ...message }, done => setWork(w => w && { ...w, done }));
        forget(); setCampaignId(id); setStep('track'); void refreshList();
      } else {
        const begin = { name, rows: [] as Row[], running: true, stage: '', error: '' };
        setBasic(begin); setStep('track');
        let error = '';
        try { await sendBasic(app, rows, files, r => setBasic(b => b && { ...b, rows: r }), stage => setBasic(b => b && { ...b, stage })); } catch (e) { error = (e as Error).message; }
        setBasic(b => b && { ...b, running: false, stage: '', error });
      }
    } catch (e) { setProblem((e as Error).message); }
    finally { setWork(null); running.current = false; }
  };

  const held = rows.length - ready, listed = !!register || !!pasted.trim();
  const done: Partial<Record<Step, boolean>> = { files: rows.length > 0, match: ready > 0 && !held, message: full && visited && !!message.subject.trim() && !!message.body.trim() && !unknownFields.length && ready > 0 };
  const hint: Partial<Record<Step, string>> = {
    files: listed && pdfs.length ? `${plural(pdfs.length, 'PDF')}` : 'List and PDFs',
    match: rows.length ? held ? `${n(held)} to fix` : 'All ready' : 'Check everything',
    message: full ? 'Your own words' : 'Built-in',
    send: ready ? plural(ready, 'letter') : 'Review first',
  };
  const isLive = sendingNow || !!basic?.running;
  const go = (next: Step) => { if (next === 'message') setVisited(true); setStep(next); window.scrollTo({ top: 0 }); };
  return <div className="m-work">
    <nav className="m-steps" aria-label="Steps">
      <ol>{STEPS.slice(0, 4).map(([id, label], i) => <li key={id} className={(done[id] ? 'done' : '') + (id === 'match' && held ? ' attention' : '')}><button aria-current={step === id ? 'step' : undefined} onClick={() => go(id)}><i>{done[id] ? <Check size={15} strokeWidth={3} /> : i + 1}</i><span>{label}<small>{hint[id]}</small></span></button></li>)}</ol>
      <div>{STEPS.slice(4).map(([id, label, Icon]) => <button key={id} aria-current={step === id ? 'step' : undefined} onClick={() => go(id)}><Icon size={16} />{label}{id === 'track' && isLive && <em>Live</em>}</button>)}</div>
    </nav>
    {work && <div className="m-progress" role="status"><span>{work.text}{work.total > 0 && ` · ${work.done.toLocaleString()} of ${work.total.toLocaleString()}`}</span><progress max={work.total || undefined} value={work.total ? work.done : undefined} /></div>}
    {problem && <p className="m-note bad" role="alert">{problem}</p>}
    {pumpProblem && <p className="m-note warn" role="alert">Sending is waiting and will try again by itself: {pumpProblem}</p>}
    <main key={step} className="m-enter">
      {step === 'files' && <FilesStep app={app} register={register} pasted={pasted} pdfs={pdfs} busy={locked} onRegister={f => { setRegister(f); clearChecks(); }} onPaste={t => { setPasted(t); clearChecks(); }} onPdfs={f => { setPdfs(f); clearChecks(); }} onCheck={runCheck} />}
      {step === 'match' && <MatchStep app={app} rows={rows} unused={unused} note={checkNote} full={full} busy={locked} onFix={fixEmails} onAccept={accept} onAllow={allow} onRecheck={recheck} onNext={() => go(full ? 'message' : 'send')} onFiles={() => go('files')} />}
      {step === 'message' && <MessageStep app={app} full={full} message={message} onChange={changeMessage} columns={columns} unknown={unknownFields} sample={rows.find(r => r.status === 'matched')} busy={locked} onNext={() => go('send')} />}
      {step === 'send' && <SendStep app={app} server={server} rows={rows} files={files} message={message} unknown={unknownFields} busy={locked} resuming={draft.current.saved.size} blocked={sendingNow} onStart={start} onStep={go} />}
      {step === 'track' && (full
        ? <TrackStep key={campaignId} app={app} name={live.campaign?.name || ''} campaign={live.campaign} rows={live.rows} tracked={server.webhook} schedule={server.schedule} error={live.error} seen={live.seen} loading={!!campaignId && !live.campaign && !live.error} onRefresh={async () => { await live.refresh(); await refreshList(); }} />
        : <TrackStep app={app} name={basic?.name || ''} campaign={null} rows={basic?.rows || []} tracked={false} schedule={false} error={basic?.error || ''} seen={0} loading={!!basic?.running && !basic.rows.length} stage={basic?.running ? basic.stage : ''} />)}
      {step === 'history' && <HistoryStep full={full} list={list} error={listError} onOpen={id => { setCampaignId(id); setStep('track'); }} onReuse={c => { changeMessage({ subject: c.subject, body: c.body }); setStep('message'); }} onRefresh={refreshList} />}
    </main>
  </div>;
}
