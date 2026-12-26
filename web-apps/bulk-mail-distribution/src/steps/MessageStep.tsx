import { useRef, useState } from 'react';
import { ArrowRight, Bold, Paperclip, Send, Trash2 } from 'lucide-react';
import type { MailApp } from '../lib/apps';
import type { Checked } from '../lib/validate';
import { call } from '../lib/server';
import { useTools } from './dialog';
import { render } from '../../../../supabase/functions/_shared/mail-template';

export interface Message { subject: string; body: string }
const COPY: Record<MailApp['id'], [string, string]> = {
  enrollment: ['Enrollment Letter - {{Student Name}}', 'Please find your enrollment letter attached.'],
  jain_certificate: ['JAIN University Certificate - {{Student Name}}', 'Please find your JAIN University certificate attached.'],
  stipend_payslip: ['Stipend Payslip - {{Student Name}}', 'Please find your stipend payslip attached. It is confidential, so please do not share it.'],
};
export const defaults = (app: MailApp): Message => ({ subject: COPY[app.id][0], body: `Dear {{Student Name}},\n\n${COPY[app.id][1]}\n\n${app.identifier}: **{{${app.identifier}}}**\n\nBest regards,\n${app.team}\nDMCFS` });

type Saved = Record<string, Message>;
const load = (key: string): Saved => { try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { return {}; } };

export function MessageStep({ app, full, message, onChange, columns, unknown, sample, busy, onNext }: { app: MailApp; full: boolean; message: Message; onChange: (m: Message) => void; columns: string[]; unknown: string[]; sample?: Checked; busy: boolean; onNext: () => void }) {
  const key = `mail-studio-templates-${app.id}`, { ask, toast } = useTools();
  const [saved, setSaved] = useState<Saved>(() => load(key)), [name, setName] = useState(''), [test, setTest] = useState<{ text: string; tone: string } | null>(null);
  const subject = useRef<HTMLInputElement>(null), body = useRef<HTMLTextAreaElement>(null), last = useRef<'subject' | 'body'>('body');
  if (!full) return <section className="m-card"><h2>The message is fixed for now</h2><p>The send functions on your server use their own built-in message, so text written here would not reach students. Custom messages switch on once the Mail Studio server is installed. The steps are in <code>docs/MAIL_STUDIO_SETUP.md</code>.</p><div className="m-row"><button className="btn primary" onClick={onNext}>Continue with the built-in message</button></div></section>;
  const fields = [...new Set(['Student Name', app.identifier, ...columns])], values = sample?.values || Object.fromEntries(fields.map(f => [f, `[${f}]`]));
  const view = render(message.subject, message.body, values);
  const insert = (before: string, after = '') => {
    const part = after ? 'body' : last.current, el = (part === 'subject' ? subject : body).current!, a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
    onChange({ ...message, [part]: el.value.slice(0, a) + before + el.value.slice(a, b) + after + el.value.slice(b) });
    requestAnimationFrame(() => { el.focus(); const at = after ? b + before.length : a + before.length; el.setSelectionRange(at, at); });
  };
  const store = (next: Saved) => { setSaved(next); localStorage.setItem(key, JSON.stringify(next)); };
  const send = async () => {
    setTest({ text: 'Sending the test…', tone: 'info' });
    try { const { to } = await call<{ to: string }>({ action: 'test', ...message, fields: values }); setTest({ text: `Test sent to ${to} (without a PDF).`, tone: 'good' }); }
    catch (e) { setTest({ text: (e as Error).message, tone: 'bad' }); }
  };
  return <>
    <div className="m-two">
      <section className="m-card m-form"><h2>Your message</h2>
        <div className="m-row"><select aria-label="Saved message" value="" onChange={e => { const v = e.target.value; if (v === '*') onChange(defaults(app)); else if (saved[v]) { onChange(saved[v]); setName(v); } }}><option value="" disabled>Open a saved message</option><option value="*">Standard message</option>{Object.keys(saved).map(k => <option key={k}>{k}</option>)}</select></div>
        <label>Subject<input ref={subject} maxLength={300} value={message.subject} disabled={busy} onFocus={() => { last.current = 'subject'; }} onChange={e => onChange({ ...message, subject: e.target.value })} /></label>
        <label>Message<textarea ref={body} rows={13} maxLength={20000} value={message.body} disabled={busy} onFocus={() => { last.current = 'body'; }} onChange={e => onChange({ ...message, body: e.target.value })} /></label>
        <div><small>Click to add a detail from your list</small><div className="m-chips">{fields.map(f => <button key={f} type="button" disabled={busy} onClick={() => insert(`{{${f}}}`)}>{f}</button>)}<button type="button" disabled={busy} onClick={() => insert('**', '**')}><Bold size={13} /> Bold</button></div></div>
        {unknown.length > 0 && <p className="m-note bad" role="alert">Your list has no column called {unknown.map(u => `"${u}"`).join(', ')}. Correct the name inside the double brackets.</p>}
        <form className="m-row" onSubmit={async e => { e.preventDefault(); const as = name.trim(); if (as && (!saved[as] || await ask({ title: `Replace "${as}"?`, body: 'The earlier saved message will be lost.', yes: 'Replace' }))) { store({ ...saved, [as]: message }); toast('Message saved'); } }}><input aria-label="Name for this message" placeholder="Name this message" value={name} maxLength={60} onChange={e => setName(e.target.value)} /><button className="btn" disabled={!name.trim()}>Save message</button>{saved[name.trim()] && <button type="button" className="btn" aria-label="Delete saved message" onClick={async () => { if (!await ask({ title: `Delete "${name.trim()}"?`, yes: 'Delete', danger: true })) return; const next = { ...saved }; delete next[name.trim()]; store(next); setName(''); }}><Trash2 size={15} /></button>}</form>
      </section>
      <section className="m-card"><h2>What the student sees</h2><p>{sample ? `Shown for ${sample.name}` : 'Shown with example details'}</p>
        <article className="m-preview"><h3>{view.subject || 'No subject'}</h3><p className="to">To {sample?.email || 'student@email'}</p><div dangerouslySetInnerHTML={{ __html: view.html }} /><footer><Paperclip size={14} /> {sample?.enrollmentNo || app.identifier}.pdf</footer></article>
        <div className="m-row"><button className="btn" disabled={busy || test?.tone === 'info'} onClick={send}><Send size={15} /> Send a test to me</button></div>{test && <p className={`m-note ${test.tone}`} role="status">{test.text}</p>}
      </section>
    </div>
    <div className="m-next"><span>Every student gets their own details and PDF.</span><button className="btn primary big" disabled={!message.subject.trim() || !message.body.trim() || unknown.length > 0} onClick={onNext}>Review and send <ArrowRight size={17} /></button></div>
  </>;
}
