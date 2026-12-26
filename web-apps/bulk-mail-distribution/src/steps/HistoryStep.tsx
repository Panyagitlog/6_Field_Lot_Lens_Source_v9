import type { Campaign, Status } from '../lib/server';
import { Empty, n, plural } from './parts';

const LABEL = { preparing: ['Not started', 'mute'], running: ['Sending', 'info'], paused: ['Paused', 'warn'], stopped: ['Stopped', 'bad'], completed: ['Finished', 'good'] } as const;
export function HistoryStep({ full, list, error, onOpen, onReuse, onRefresh }: { full: boolean; list: Campaign[]; error: string; onOpen: (id: string) => void; onReuse: (c: Campaign) => void; onRefresh: () => void }) {
  if (!full) return <Empty title="History needs the Mail Studio server">Basic sending keeps results only while this window is open. Download the Excel report after each send.</Empty>;
  if (error) return <p className="m-note bad" role="alert">{error} <button className="link" onClick={onRefresh}>Try again</button></p>;
  if (!list.length) return <Empty title="No campaigns yet">Every campaign you send is kept here with its full report.</Empty>;
  return <ul className="m-history">{list.map(c => {
    const total = c.expected - (c.counts.held || 0), v = (...k: Status[]) => k.reduce((a, x) => a + (c.counts[x] || 0), 0);
    const parts: [string, string, number][] = [['good', 'delivered', v('delivered')], ['info', 'sent', v('sent')], ['warn', 'delayed or unconfirmed', v('delayed', 'unknown')], ['bad', 'bounced', v('bounced', 'complained')], ['bad', 'not sent', v('failed')], ['mute', 'cancelled', v('cancelled')], ['mute', 'waiting', v('queued', 'sending')]];
    return <li key={c.id} className="m-card"><div><h2>{c.name} <span className={`m-tag ${LABEL[c.status][1]}`}>{LABEL[c.status][0]}</span></h2><p>{new Date(c.created_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {plural(total, 'letter')}{c.counts.held ? ` · ${n(c.counts.held)} held` : ''}</p></div>
      <div className="m-row"><button className="btn quiet" onClick={() => onReuse(c)}>Use message again</button><button className="btn" onClick={() => onOpen(c.id)}>Open report</button></div>
      <div className="m-split" aria-hidden="true">{parts.map(([tone, label, x]) => x > 0 && total > 0 && <i key={label} className={tone} style={{ width: `${x / total * 100}%` }} />)}</div>
      <ul className="m-legend">{parts.filter(p => p[2]).map(([tone, label, x]) => <li key={label} className={tone}><b>{n(x)}</b> {label}</li>)}</ul></li>;
  })}</ul>;
}
