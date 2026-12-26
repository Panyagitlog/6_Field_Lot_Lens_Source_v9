import { useEffect, useMemo, useState } from 'react';
import { Download, Pause, Play, RotateCcw, Square } from 'lucide-react';
import type { MailApp } from '../lib/apps';
import { rpc, type Campaign, type Row, type Status } from '../lib/server';
import { STATUS, saveReport } from '../lib/report';
import { useTools } from './dialog';
import { EmailEdit, Empty, Table, n, plural, type Filter } from './parts';
import { Stat } from './MatchStep';

const STATE = { preparing: ['Not started', 'mute'], running: ['Sending', 'info'], paused: ['Paused', 'warn'], stopped: ['Stopped', 'bad'], completed: ['All letters processed', 'good'] } as const;
const LEGEND = [['good', 'Delivered'], ['info', 'Sent, awaiting confirmation'], ['warn', 'Delayed or unconfirmed'], ['bad', 'Bounced or not sent']];
const PARTS: [string, Status[]][] = [['good', ['delivered']], ['info', ['sent']], ['warn', ['delayed', 'unknown']], ['bad', ['bounced', 'complained', 'failed']]];

export function TrackStep({ app, name, campaign, rows, tracked, schedule, error, seen, loading, stage, onRefresh }: { app: MailApp; name: string; campaign: Campaign | null; rows: Row[]; tracked: boolean; schedule: boolean; error: string; seen: number; loading: boolean; stage?: string; onRefresh?: () => Promise<void> }) {
  const [filter, setFilter] = useState('all'), [acting, setActing] = useState(false), [problem, setProblem] = useState(''), [, tick] = useState(0), { ask, toast } = useTools();
  useEffect(() => { const t = window.setInterval(() => tick(v => v + 1), 1000); return () => window.clearInterval(t); }, []);
  const filters = useMemo<Filter<Row>[]>(() => [{ id: 'all', label: 'All', test: () => true }, ...(Object.keys(STATUS) as Status[]).map(s => ({ id: s, label: STATUS[s].label, tone: STATUS[s].tone, test: (r: Row) => r.status === s }))], []);
  const count = useMemo(() => { const c = {} as Record<Status, number>; for (const s of Object.keys(STATUS) as Status[]) c[s] = 0; for (const r of rows) c[r.status]++; return c; }, [rows]);
  if (loading) return <div className="m-progress" role="status"><span>{stage || 'Opening the report'}</span><progress /><div className="m-skeleton" aria-hidden="true"><i /><i /><i /><i /></div></div>;
  if (!rows.length && !campaign) return error ? <p className="m-note bad" role="alert">{error}</p> : <Empty title="No campaign open">Send a campaign, or open an earlier one from History, to see its live report.</Empty>;
  const total = rows.length - count.held, waiting = count.queued + count.sending, accepted = count.sent + count.delayed + count.delivered + count.bounced + count.complained, bad = count.bounced + count.complained;
  const now = Date.now(), lately = rows.filter(r => r.sent_at && now - Date.parse(r.sent_at) < 120000), first = lately.reduce((a, r) => Math.min(a, Date.parse(r.sent_at!)), now);
  const rate = lately.length > 3 ? lately.length / Math.max(10, (now - first) / 1000) * 60 : 0, sending = campaign?.status === 'running' || !!stage;
  const act = async (work: () => Promise<unknown>) => { setActing(true); setProblem(''); try { await work(); await onRefresh?.(); } catch (e) { setProblem((e as Error).message); } finally { setActing(false); } };
  const control = (action: string) => act(() => rpc('mail_studio_control', { p_campaign: campaign!.id, p_action: action }));
  const pct = (v: number) => total ? `${(v / total * 100).toFixed(v && v / total < 0.1 ? 1 : 0)}%` : '';
  const state = campaign ? STATE[campaign.status] : stage ? STATE.running : error ? STATE.stopped : STATE.completed;
  return <>
    <section className="m-card m-live">
      <Ring value={tracked ? count.delivered : accepted} total={total} label={tracked ? 'delivered' : 'sent'} live={sending} />
      <div>
      <div className="m-row between"><div><h2>{name} <span className={`m-tag ${state[1]}`}>{state[0]}</span></h2><p>{stage || (sending && rate ? `${n(Math.round(rate))} a minute · about ${n(Math.max(1, Math.ceil(waiting / rate)))} min left` : `${plural(total, 'letter')}`)}{seen > 0 && ` · updated ${Math.max(0, Math.round((now - seen) / 1000))}s ago`}</p></div>
        <div className="m-row">{campaign?.status === 'running' && <button className="btn" disabled={acting} onClick={() => control('pause')}><Pause size={15} /> Pause</button>}{campaign?.status === 'paused' && <button className="btn primary" disabled={acting} onClick={() => control('resume')}><Play size={15} /> Resume</button>}
          {campaign && count.failed > 0 && campaign.status !== 'stopped' && campaign.status !== 'preparing' && <button className="btn" disabled={acting} onClick={() => control('retry_failed')}><RotateCcw size={15} /> Try {n(count.failed)} again</button>}
          {campaign && ['running', 'paused', 'preparing'].includes(campaign.status) && <button className="btn danger" disabled={acting} onClick={async () => { if (await ask({ title: 'Stop this campaign for good?', body: `${plural(waiting, 'letter')} not yet sent will be cancelled. Letters already sent cannot be recalled. To take a break, use Pause instead.`, yes: 'Stop campaign', no: 'Keep sending', danger: true })) void control('stop'); }}><Square size={14} /> Stop</button>}
          <button className="btn" disabled={!rows.length} onClick={() => saveReport(app, name, rows, tracked)}><Download size={15} /> Excel report</button></div></div>
      <div className="m-split" role="img" aria-label={`${n(count.delivered)} delivered, ${n(count.sent)} sent, ${n(bad)} bounced, ${n(count.failed)} not sent, ${n(waiting)} waiting`}>{PARTS.map(([tone, keys]) => { const v = keys.reduce((a, k) => a + count[k], 0); return v ? <i key={tone} className={tone} style={{ width: `${v / total * 100}%` }} /> : null; })}</div>
      <ul className="m-legend">{LEGEND.map(([tone, text]) => (tracked || tone !== 'good') && <li key={text} className={tone}>{text}</li>)}</ul>
      </div>
    </section>
    <div className="m-stats"><Stat label="Sent" value={accepted} note={pct(accepted)} /><Stat label="Delivered" value={tracked ? count.delivered : '—'} note={tracked ? pct(count.delivered) : 'Not tracked'} tone="good" on={filter === 'delivered'} onClick={() => setFilter('delivered')} /><Stat label="Bounced" value={tracked ? bad : '—'} note={tracked ? pct(bad) : 'Not tracked'} tone={bad ? 'bad' : ''} on={filter === 'bounced'} onClick={() => setFilter('bounced')} /><Stat label="Not sent" value={count.failed + count.cancelled} tone={count.failed ? 'bad' : ''} on={filter === 'failed' || filter === 'cancelled'} onClick={() => setFilter(count.failed ? 'failed' : 'cancelled')} /><Stat label="Waiting" value={waiting} on={filter === 'queued'} onClick={() => setFilter('queued')} /><Stat label="Held" value={count.held} on={filter === 'held'} onClick={() => setFilter('held')} /></div>
    {campaign?.status === 'paused' && campaign.pause_reason && <p className="m-note warn" role="alert">{campaign.pause_reason}</p>}
    {campaign?.status === 'running' && <p className="m-note info">{schedule ? 'Sending continues on the server even if you close this window.' : 'Sending pauses if you close Mail Studio and continues when you open it again. Nothing is sent twice.'}</p>}
    {(problem || error) && <p className="m-note bad" role="alert">{problem || error}</p>}
    {count.unknown > 0 && <p className="m-note warn">{plural(count.unknown, 'letter')} had no clear answer and may have been sent. Check with the mail provider before sending again.</p>}
    <Table rows={rows} filters={filters} filter={filter} onFilter={setFilter} id={r => r.id} text={r => `${r.identifier} ${r.student_name} ${r.email} ${r.file_name}`} columns={[
      { title: 'Status', cell: r => <span className={`m-tag ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span> }, { title: app.identifier, cell: r => r.identifier, className: 'id' }, { title: 'Student', cell: r => r.student_name }, { title: 'Email', cell: r => r.email || '—', className: 'wide' },
      { title: 'Sent', cell: r => r.sent_at ? new Date(r.sent_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—' },
      ...(tracked ? [{ title: 'Delivered', cell: (r: Row) => r.delivered_at ? new Date(r.delivered_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—' }] : []),
      { title: 'Details', className: 'act', cell: r => <><span>{r.detail}</span>{campaign && ['bounced', 'failed'].includes(r.status) && campaign.status !== 'stopped' && <EmailEdit value={r.email} label="Correct email and resend" busy={acting} onSave={v => void act(async () => { await rpc('mail_studio_fix', { p_recipient: r.id, p_email: v }); toast(`Sending again to ${v}`); })} />}</> },
    ]} />
  </>;
}

function Ring({ value, total, label, live }: { value: number; total: number; label: string; live: boolean }) {
  // Never round up to 100% while a letter is outstanding.
  const share = total ? value / total : 0, shown = share === 1 ? 100 : Math.min(99, Math.round(share * 100));
  return <div className={'m-ring' + (live ? ' live' : '')} role="img" aria-label={`${shown}% ${label}`}><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43" /><circle cx="50" cy="50" r="43" pathLength={100} strokeDasharray={`${share * 100} 100`} className={value ? '' : 'none'} /></svg><span><b>{shown}%</b>{label}</span></div>;
}
