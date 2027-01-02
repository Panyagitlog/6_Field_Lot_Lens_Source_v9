import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, FileText, GraduationCap, LogOut, Megaphone, Wallet } from 'lucide-react';
import { supabase } from './lib/supabase';
import { apps } from './lib/apps';
import { connect, type Server } from './lib/server';
import { BroadcastsWorkspace } from './BroadcastsWorkspace';
import { Workspace } from './Workspace';
import { useTools } from './steps/dialog';

const ICONS = [FileText, GraduationCap, Wallet];
const NOTES = ['Enrollment letters', 'University documents', 'Monthly payments'];
const CHOICES = [
  ...apps.map((app, i) => ({ ...app, Icon: ICONS[i], note: NOTES[i] })),
];
const CHECKING: Server = { mode: 'checking', missing: [], webhook: false, schedule: false };

export default function DMCFSBulkApp() {
  const [section, setSection] = useState<'home' | 'edu' | 'broadcasts'>('home');
  const [activeId, setActiveId] = useState<string>(apps[0].id);
  const active = CHOICES.find(choice => choice.id === activeId) || CHOICES[0];
  const [busy, setBusy] = useState(false);
  const { ask } = useTools();
  const [userId, setUserId] = useState('');
  const [server, setServer] = useState<Server>(CHECKING);
  const [login, setLogin] = useState({ email: '', password: '', error: '' });

  useEffect(() => {
    let live = true;
    supabase.auth.getSession().then(({ data }) => { if (live) setUserId(data.session?.user.id || ''); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => setUserId(session?.user.id || ''));
    const origin = window.location.origin;
    const receiveSession = (event: MessageEvent) => {
      if (window.parent === window || origin === 'null' || event.origin !== origin || event.source !== window.parent || event.data?.source !== 'lotlens-shell' || event.data?.type !== 'bulk-mail-session') return;
      const session = event.data.session;
      if (session?.access_token && session?.refresh_token) void supabase.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
    };
    window.addEventListener('message', receiveSession);
    if (window.parent !== window && origin !== 'null') window.parent.postMessage({ source: 'lotlens-mail', type: 'bulk-mail-ready' }, origin);
    return () => { live = false; subscription.unsubscribe(); window.removeEventListener('message', receiveSession); };
  }, []);

  const check = useCallback(() => { setServer(CHECKING); return connect().then(setServer); }, []);
  useEffect(() => { if (userId) void check(); }, [userId, check]);
  const tabs = useRef<HTMLDivElement>(null);
  const keys = (e: React.KeyboardEvent) => {
    if (section !== 'edu') return;
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step || busy) return;
    const next = (CHOICES.findIndex(choice => choice.id === active.id) + step + CHOICES.length) % CHOICES.length;
    setActiveId(CHOICES[next].id); (tabs.current?.children[next] as HTMLElement)?.focus();
  };
  const title = section === 'home' ? 'Mail Studio' : section === 'edu' ? 'Edu Mail Studio' : 'Broadcasts (Marketing)';
  const subtitle = section === 'home' ? 'Choose an application to continue.'
    : section === 'edu' ? `${active.title} · ${active.description}`
    : 'Create and manage opted-in marketing campaigns.';

  if (!userId) return <main className="m-login"><form className="m-card" onSubmit={async e => { e.preventDefault(); const { error } = await supabase.auth.signInWithPassword({ email: login.email, password: login.password }); setLogin(l => ({ ...l, error: error?.message || '' })); }}>
    <img src="../art/bulk-mail.png" alt="" width={84} height={84} />
    <h1>Mail Studio</h1><p>Sign in with your DMCFS staff account.</p>
    <label>Staff email<input type="email" required autoComplete="username" value={login.email} onChange={e => setLogin({ ...login, email: e.target.value })} /></label>
    <label>Password<input type="password" required autoComplete="current-password" value={login.password} onChange={e => setLogin({ ...login, password: e.target.value })} /></label>
    <button className="btn primary">Sign in</button>{login.error && <p className="m-note bad" role="alert">{login.error}</p>}
  </form></main>;

  return <div className="m-shell">
    <header className="m-top">
      <img src="../art/bulk-mail.png" alt="" />
      <div className="m-title"><h1>{title}</h1><p>{subtitle}</p></div>
      {section !== 'home' && <button className="btn" disabled={busy} onClick={() => setSection('home')}><ArrowLeft size={16} />All applications</button>}
      {section === 'edu' && <div className="m-apps" role="tablist" aria-label="Edu Mail Studio application" ref={tabs} onKeyDown={keys}>{CHOICES.map((choice) => { const Icon = choice.Icon, on = choice.id === active.id; return <button key={choice.id} role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className={'app-switch' + (on ? ' selected' : '')} disabled={busy && !on} title={busy && !on ? 'Wait for the current upload to finish' : choice.note} onClick={() => setActiveId(choice.id)}><Icon size={16} />{choice.short}</button>; })}</div>}
      <ServerBadge server={server} onRetry={check} />
      <button className="btn quiet icon" disabled={busy} aria-label="Sign out" title="Sign out" onClick={async () => { if (await ask({ title: 'Sign out of Mail Studio?', body: 'A campaign that is sending will pause until someone signs in again.', yes: 'Sign out' })) void supabase.auth.signOut(); }}><LogOut size={16} /></button>
    </header>
    {section === 'home' && <main className="m-launcher">
      <div className="m-launcher-heading"><h2>Choose your Mail Studio</h2><p>Pick the workspace you need. Each opens its own tools and campaign history.</p></div>
      <div className="m-launcher-grid">
        <button className="m-launch-card" onClick={() => setSection('edu')}>
          <span className="m-launch-icon"><GraduationCap size={25} /></span>
          <span className="m-launch-title">Edu Mail Studio</span>
          <span className="m-launch-description">Prepare and send student documents with validation and delivery tracking.</span>
          <span className="m-launch-items">Enrollment Letters · JAIN Certificates · Stipend Payslips</span>
          <span className="m-launch-open">Open Edu Mail Studio <ArrowRight size={17} /></span>
        </button>
        <button className="m-launch-card broadcast" onClick={() => setSection('broadcasts')}>
          <span className="m-launch-icon"><Megaphone size={25} /></span>
          <span className="m-launch-title">Broadcasts (Marketing)</span>
          <span className="m-launch-description">Create campaigns for opted-in contacts, with unsubscribe handling and campaign reports.</span>
          <span className="m-launch-items">CSV audience · Custom message · Delivery history</span>
          <span className="m-launch-open">Open Broadcasts <ArrowRight size={17} /></span>
        </button>
      </div>
    </main>}
    {apps.map(app => <div key={`${userId}-${app.id}`} hidden={section !== 'edu' || active.id !== app.id}><Workspace app={app} server={server} visible={section === 'edu' && active.id === app.id} onBusy={setBusy} /></div>)}
    <div hidden={section !== 'broadcasts'}><BroadcastsWorkspace server={server} /></div>
  </div>;
}

function ServerBadge({ server, onRetry }: { server: Server; onRetry: () => void }) {
  const [text, tone, more] = server.mode === 'checking' ? ['Connecting', 'mute', 'Looking for the mail server.']
    : server.mode === 'basic' ? ['Basic sending', 'warn', server.note || 'Letters are sent with the built-in message. Your own message, delivered and bounced results need the Mail Studio server. The steps are in docs/MAIL_STUDIO_SETUP.md.']
    : server.missing.length ? ['Setup not finished', 'bad', `The mail server is missing ${server.missing.join(' and ')}.`]
    : !server.webhook ? ['Delivery tracking off', 'warn', 'Letters can be sent, but delivered and bounced results will not arrive until the webhook is set up.']
    : ['Full tracking on', 'good', `Sending as ${server.sender}. Delivered and bounced results arrive live.`];
  return <details className="m-server" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) e.currentTarget.open = false; }}><summary className={`m-tag dot ${tone}`}>{text}</summary><div><p>{more}</p>{server.mode !== 'checking' && <button className="btn" onClick={onRetry}>Check again</button>}</div></details>;
}
