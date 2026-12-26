import { useMemo, useState } from 'react';
import { ArrowRight, Download, WandSparkles } from 'lucide-react';
import type { MailApp } from '../lib/apps';
import { CHECKS, type Check, type Checked } from '../lib/validate';
import { saveChecks } from '../lib/report';
import { useTools } from './dialog';
import { EmailEdit, Empty, Table, n, plural, type Filter } from './parts';

export function MatchStep({ app, rows, unused, note, full, busy, onFix, onAccept, onAllow, onRecheck, onNext, onFiles }: { app: MailApp; rows: Checked[]; unused: string[]; note: string; full: boolean; busy: boolean; onFix: (changes: Map<number, string>) => void; onAccept: (rows: number[], kind: Check) => void; onAllow: (row: number, email: string) => void; onRecheck: () => void; onNext: () => void; onFiles: () => void }) {
  const [filter, setFilter] = useState('all'), [edited, setEdited] = useState(false), { ask } = useTools();
  const filters = useMemo<Filter<Checked>[]>(() => [{ id: 'all', label: 'All', test: () => true }, { id: 'fix', label: 'To fix', tone: 'warn', test: r => r.status !== 'matched' }, ...(Object.keys(CHECKS) as Check[]).map(k => ({ id: k, label: CHECKS[k].label, tone: CHECKS[k].tone, test: (r: Checked) => r.status === k }))], []);
  const suggested = useMemo(() => new Map(rows.filter(r => r.status !== 'matched' && r.suggestion).map(r => [r.row, r.suggestion!])), [rows]);
  if (!rows.length) return <Empty title="Nothing checked yet" action={<button className="btn primary" onClick={onFiles}>Add files</button>}>Add the student list and PDFs, then run the check.</Empty>;
  const ready = rows.filter(r => r.status === 'matched').length, held = rows.length - ready, kind = filter as Check, bulk = CHECKS[kind]?.accept ? rows.filter(r => r.status === kind) : [];
  const fix = (changes: Map<number, string>) => { onFix(changes); setEdited(true); };
  return <>
    <div className="m-stats"><Stat label="Students" value={rows.length} on={filter === 'all'} onClick={() => setFilter('all')} /><Stat label="Ready to send" value={ready} tone="good" on={filter === 'matched'} onClick={() => setFilter('matched')} /><Stat label="To fix" value={held} tone={held ? 'warn' : ''} on={filter === 'fix'} onClick={() => setFilter('fix')} /><Stat label="PDFs without a student" value={unused.length} tone={unused.length ? 'warn' : ''} /></div>
    {suggested.size > 0 && <div className="m-note info"><span>{plural(suggested.size, 'email address', 'email addresses')} can be corrected, for example <b>{rows.find(r => suggested.has(r.row))!.email}</b> to <b>{[...suggested.values()][0]}</b>.</span><button className="btn" disabled={busy} onClick={() => fix(suggested)}><WandSparkles size={15} /> Correct all {n(suggested.size)}</button></div>}
    {edited && full && <div className="m-note info"><span>You changed some addresses. Check their domains and earlier bounces too.</span><button className="btn" disabled={busy} onClick={() => { setEdited(false); onRecheck(); }}>Check again</button></div>}
    {note && <p className="m-note warn">{note}</p>}
    {unused.length > 0 && <details className="m-note warn"><summary>{plural(unused.length, 'PDF has', 'PDFs have')} no student in the list and will not be sent</summary><p>{unused.slice(0, 50).join(', ')}{unused.length > 50 && ` and ${n(unused.length - 50)} more (all are in the Excel download)`}</p></details>}
    <Table rows={rows} filters={filters} filter={filter} onFilter={setFilter} id={r => r.row} text={r => `${r.enrollmentNo} ${r.name} ${r.email} ${r.document}`}
      tools={<>{bulk.length > 1 && <button className="btn" disabled={busy} onClick={async () => { if (await ask({ title: `${CHECKS[kind].accept} for all ${n(bulk.length)}?`, body: 'These students will move to Ready and their letters will be sent.', yes: 'Yes, mark all' })) { onAccept(bulk.map(r => r.row), kind); setFilter('all'); } }}>{CHECKS[kind].accept} (all {n(bulk.length)})</button>}<button className="btn" onClick={() => saveChecks(app, rows, unused)}><Download size={15} /> Excel</button></>}
      columns={[
        { title: 'Result', cell: r => <span className={`m-tag ${CHECKS[r.status].tone}`}>{CHECKS[r.status].label}</span> },
        { title: app.identifier, cell: r => r.enrollmentNo, className: 'id' }, { title: 'Student', cell: r => r.name }, { title: 'Email', cell: r => r.email || '—', className: 'wide' }, { title: 'PDF', cell: r => r.document || '—', className: 'wide' },
        { title: 'What to do', className: 'act', cell: r => r.status === 'matched' ? '' : <><span>{r.error}</span><div className="m-row">
          {r.suggestion && <button className="link" disabled={busy} onClick={() => fix(new Map([[r.row, r.suggestion!]]))}>Use {r.suggestion}</button>}
          {['invalid_email', 'suspected_dummy', 'dead_domain', 'bounced_before', 'duplicate'].includes(r.status) && <EmailEdit value={r.email} suggestion={r.suggestion} label="Edit email" busy={busy} onSave={v => fix(new Map([[r.row, v]]))} />}
          {CHECKS[r.status].accept && <button className="link" disabled={busy} onClick={() => onAccept([r.row], r.status)}>{CHECKS[r.status].accept}</button>}
          {r.status === 'bounced_before' && <button className="link" disabled={busy} onClick={() => onAllow(r.row, r.email)}>Allow again</button>}
        </div></> },
      ]} />
    <div className="m-next"><span>{held ? `${plural(held, 'student')} will be held back and listed in the report.` : 'Every student is ready.'}</span><button className="btn primary big" disabled={!ready || busy} onClick={onNext}>{full ? 'Write the message' : 'Review and send'} <ArrowRight size={17} /></button></div>
  </>;
}
export function Stat({ label, value, tone = '', note, on, onClick }: { label: string; value: number | string; tone?: string; note?: string; on?: boolean; onClick?: () => void }) {
  const inner = <><span>{label}</span><b>{typeof value === 'number' ? n(value) : value}</b>{note && <small>{note}</small>}</>;
  return onClick ? <button className={`m-stat ${tone}`} aria-pressed={!!on} onClick={onClick}>{inner}</button> : <div className={`m-stat ${tone}`}>{inner}</div>;
}
