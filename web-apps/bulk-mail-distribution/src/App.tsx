import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, GraduationCap, LogOut, Wallet } from 'lucide-react';
import { supabase } from './lib/supabase';
import { apps, type MailApp } from './lib/apps';
import { connect, type Server } from './lib/server';
import { Workspace } from './Workspace';

const ICONS = [FileText, GraduationCap, Wallet];
const NOTES = ['Enrollment letters', 'University documents', 'Monthly payments'];
const CHECKING: Server = { mode: 'checking', missing: [], webhook: false, schedule: false };

export default function DMCFSBulkApp() {
  const [active, setActive] = useState<MailApp>(apps[0]);
  const [busy, setBusy] = useState(false);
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
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step || busy) return;
    const next = (apps.indexOf(active) + step + apps.length) % apps.length;
    setActive(apps[next]); (tabs.current?.children[next] as HTMLElement)?.focus();
  };

  if (!userId) return <main className="m-login"><form className="m-card" onSubmit={async e => { e.preventDefault(); const { error } = await supabase.auth.signInWithPassword({ email: login.email, password: login.password }); setLogin(l => ({ ...l, error: error?.message || '' })); }}>
    <img src="../art/bulk-mail.png" alt="" width={84} height={84} />
    <h1>Mail Studio</h1><p>Sign in with your DMCFS staff account.</p>
    <label>Staff email<input type="email" required autoComplete="username" value={login.email} onChange={e => setLogin({ ...login, email: e.target.value })} /></label>
    <label>Password<input type="password" required autoComplete="current-password" value={login.password} onChange={e => setLogin({ ...login, password: e.target.value })} /></label>
    <button className="btn primary">Sign in</button>{login.error && <p className="m-note bad" role="alert">{login.error}</p>}
  </form></main>;

  return <div className="m-shell">
    <header className="m-top">
      <div className="m-apps" role="tablist" aria-label="Mail application" ref={tabs} onKeyDown={keys}>{apps.map((app, i) => { const Icon = ICONS[i], on = app.id === active.id; return <button key={app.id} role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className={'app-switch' + (on ? ' selected' : '')} disabled={busy && !on} title={busy && !on ? 'Wait for the current upload to finish' : undefined} onClick={() => setActive(app)}><Icon size={18} /><span>{app.short}<small>{NOTES[i]}</small></span></button>; })}</div>
      <button className="btn quiet" disabled={busy} onClick={() => { if (window.confirm('Sign out of Mail Studio?')) void supabase.auth.signOut(); }}><LogOut size={15} /> Sign out</button>
    </header>
    {apps.map(app => <div key={`${userId}-${app.id}`} hidden={active.id !== app.id}><Workspace app={app} server={server} visible={active.id === app.id} onBusy={setBusy} onCheckServer={check} /></div>)}
  </div>;
}
