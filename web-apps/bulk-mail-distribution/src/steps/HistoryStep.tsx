import type { Campaign, Status } from '../lib/server';
import { Empty, n } from './parts';

const LABEL = { preparing: ['Not started', 'mute'], running: ['Sending', 'info'], paused: ['Paused', 'warn'], stopped: ['Stopped', 'bad'], completed: ['Finished', 'good'] } as const;
export function HistoryStep({ full, list, error, onOpen, onReuse, onRefresh }: { full: boolean; list: Campaign[]; error: string; onOpen: (id: string) => void; onReuse: (c: Campaign) => void; onRefresh: () => void }) {
  if (!full) return <Empty title="History needs the Mail Studio server">Basic sending keeps results only while this window is open. Download the Excel report after each send.</Empty>;
  if (error) return <p className="m-note bad" role="alert">{error} <button className="link" onClick={onRefresh}>Try again</button></p>;
  if (!list.length) return <Empty title="No campaigns yet">Every campaign you send is kept here with its full report.</Empty>;
  const sum = (c: Campaign, ...s: Status[]) => n(s.reduce((a, k) => a + (c.counts[k] || 0), 0));
  return <div className="m-card m-table"><div className="m-scroll"><table><thead><tr>{['Campaign', 'State', 'Letters', 'Delivered', 'Sent', 'Bounced', 'Not sent', 'Held', ''].map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead><tbody>{list.map(c => <tr key={c.id}><td className="wide"><b>{c.name}</b><br /><small>{new Date(c.created_at).toLocaleString()}</small></td><td><span className={`m-tag ${LABEL[c.status][1]}`}>{LABEL[c.status][0]}</span></td><td>{n(c.expected - (c.counts.held || 0))}</td><td>{sum(c, 'delivered')}</td><td>{sum(c, 'sent', 'delayed')}</td><td>{sum(c, 'bounced', 'complained')}</td><td>{sum(c, 'failed', 'cancelled')}</td><td>{sum(c, 'held')}</td><td><div className="m-row"><button className="link" onClick={() => onOpen(c.id)}>Open report</button><button className="link" onClick={() => onReuse(c)}>Use message again</button></div></td></tr>)}</tbody></table></div></div>;
}
