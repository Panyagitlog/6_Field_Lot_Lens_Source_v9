import { useMemo, useState } from 'react';
import { Send } from 'lucide-react';
import type { MailApp } from '../lib/apps';
import type { Server } from '../lib/server';
import { CHECKS, type Check, type Checked } from '../lib/validate';
import type { Message } from './MessageStep';
import type { Step } from '../Workspace';
import { Empty, n, plural } from './parts';

export function SendStep({ app, server, rows, files, message, unknown, busy, resuming, blocked, onStart, onStep }: { app: MailApp; server: Server; rows: Checked[]; files: Map<string, File>; message: Message; unknown: string[]; busy: boolean; resuming: number; blocked: boolean; onStart: (name: string) => void; onStep: (s: Step) => void }) {
  const [name, setName] = useState(`${app.title} ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`), [sure, setSure] = useState(false);
  const ready = useMemo(() => rows.filter(r => r.status === 'matched'), [rows]), held = rows.length - ready.length;
  const size = useMemo(() => ready.reduce((a, r) => a + (files.get(r.document)?.size || 0), 0) / 1048576, [ready, files]);
  if (!rows.length) return <Empty title="Nothing to send yet" action={<button className="btn primary" onClick={() => onStep('files')}>Add files</button>}>Add and check your files first.</Empty>;
  const full = server.mode === 'full', reasons = (Object.keys(CHECKS) as Check[]).filter(k => k !== 'matched').map(k => [k, rows.filter(r => r.status === k).length] as const).filter(([, c]) => c);
  const stop = !ready.length ? 'No student is ready to send.' : server.mode === 'checking' ? 'Connecting to the server.' : full && server.missing.length ? `The mail server is missing ${server.missing.join(' and ')}.` : full && unknown.length ? 'The message uses a detail that is not in your list.' : '';
  return <section className="m-card m-form m-review"><h2>Review and send</h2>
    <dl><dt>Letters to send</dt><dd><b>{n(ready.length)}</b> with one PDF each ({size < 1 ? 'under 1' : n(Math.round(size))} MB in total)</dd>
      <dt>Held back</dt><dd>{held ? <>{reasons.map(([k, c]) => `${CHECKS[k].label} ${n(c)}`).join(' · ')} <button className="link" onClick={() => onStep('match')}>Review</button></> : 'None'}</dd>
      <dt>Message</dt><dd>{full ? <>{message.subject} <button className="link" onClick={() => onStep('message')}>Edit</button></> : 'Built-in message on your server'}</dd>
      {full && server.sender && <><dt>From</dt><dd>{server.sender}</dd></>}
      <dt>Results</dt><dd>{full && server.webhook ? 'Sent, delivered and bounced, updated live' : 'Accepted or not sent only. Delivered and bounced are not tracked'}</dd>
      {full && <><dt>Sending time</dt><dd>About {n(Math.max(1, Math.ceil(ready.length / 5 / 60)))} min after the upload</dd></>}
    </dl>
    {!full && <p className="m-note warn">Keep this window open until sending finishes. If it closes, the rest are not sent and this report is lost.</p>}
    {!full && <p className="m-note warn">Basic sending cannot see earlier batches, so check that these letters have not already been sent.</p>}
    {blocked && <p className="m-note info">Another campaign is still sending. This one will share the queue with it.</p>}
    {resuming > 0 && !busy && <p className="m-note info">{plural(resuming, 'row')} already saved. Continuing will not upload them again.</p>}
    <label>Campaign name<input value={name} maxLength={200} disabled={busy || resuming > 0} onChange={e => setName(e.target.value)} /></label>
    <label className="m-check"><input type="checkbox" checked={sure} disabled={busy} onChange={e => setSure(e.target.checked)} /> These are the correct {app.title.toLowerCase()} and I want to email {plural(ready.length, 'student')}. Sent mail cannot be recalled.</label>
    <div className="m-next"><span>{stop}</span><button className="btn primary" disabled={!!stop || busy || !sure || !name.trim()} onClick={() => { setSure(false); onStart(name.trim()); }}><Send size={16} /> {resuming ? 'Continue' : `Send ${plural(ready.length, 'letter')}`}</button></div>
  </section>;
}
