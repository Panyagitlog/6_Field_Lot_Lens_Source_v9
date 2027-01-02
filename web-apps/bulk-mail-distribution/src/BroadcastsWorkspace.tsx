import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, Eye, FileSpreadsheet, History, RefreshCw, Send, Square, X } from 'lucide-react';
import DOMPurify from 'dompurify';
import { encodeHtmlBody, placeholders, missing, render, used } from '../../../supabase/functions/_shared/mail-template';
import { MARKETING_HTML_ALLOWED_ATTRIBUTES, MARKETING_HTML_ALLOWED_STYLES, MARKETING_HTML_ALLOWED_TAGS } from '../../../supabase/functions/_shared/marketing-html-policy';
import { createBroadcastTemplate, parseBroadcastCsv, parseBroadcastWorkbook, type BroadcastContact } from './lib/broadcast';
import { call, chunks, rpc, useCampaign, usePump, type Campaign, type Row, type Server, type Status } from './lib/server';
import { useTools } from './steps/dialog';
import { n, plural } from './steps/parts';

const STATUS: Record<Status, string> = {
  held: 'Held', queued: 'Waiting', sending: 'Sending', sent: 'Sent', delayed: 'Delayed', delivered: 'Delivered',
  bounced: 'Bounced', complained: 'Marked as spam', failed: 'Not sent', unknown: 'Unconfirmed', cancelled: 'Cancelled',
};
const SAMPLE_FIELDS = { Name: 'Alex Morgan', 'Student Name': 'Alex Morgan', Email: 'alex@example.com' };
const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MAX_CAMPAIGN_CONTACTS = 100000;
const HTML_BODY_LIMIT = 20000 - '<!--mail-studio-html-v1-->\n'.length;
const PREVIEW_SANITIZER = {
  ALLOWED_TAGS: MARKETING_HTML_ALLOWED_TAGS,
  ALLOWED_ATTR: [...new Set(Object.values(MARKETING_HTML_ALLOWED_ATTRIBUTES).flat())],
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
};

function sanitizePreviewHtml(value: string) {
  const cleaned = DOMPurify.sanitize(value, PREVIEW_SANITIZER);
  const document = new DOMParser().parseFromString(cleaned, 'text/html');
  const styles: Record<string, RegExp[]> = MARKETING_HTML_ALLOWED_STYLES['*'];
  for (const element of Array.from(document.body.querySelectorAll<HTMLElement>('[style]'))) {
    const declarations = (element.getAttribute('style') || '').split(';').flatMap((declaration) => {
      const colon = declaration.indexOf(':');
      if (colon < 1) return [];
      const property = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).trim();
      const allowed = styles[property];
      if (!allowed || /(?:url|expression|@import|\\\\)/i.test(value) || !allowed.some((rule) => rule.test(value))) return [];
      return [`${property}:${value}`];
    });
    if (declarations.length) element.setAttribute('style', declarations.join(';'));
    else element.removeAttribute('style');
  }
  return document.body.innerHTML;
}

export function BroadcastsWorkspace({ server }: { server: Server }) {
  const { ask, toast } = useTools();
  const [contacts, setContacts] = useState<BroadcastContact[]>([]);
  const [fileName, setFileName] = useState('');
  const [csvError, setCsvError] = useState('');
  const [campaignName, setCampaignName] = useState(`Marketing broadcast ${new Date().toLocaleDateString()}`);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [htmlBody, setHtmlBody] = useState('');
  const [format, setFormat] = useState<'text' | 'html'>('text');
  const [attested, setAttested] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState('');
  const [draftId, setDraftId] = useState('');
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [listError, setListError] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [acting, setActing] = useState(false);
  const [view, setView] = useState<'compose' | 'history'>('compose');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [tracking, setTracking] = useState({ webhook: server.webhook, lastEvent: server.lastEvent || null });
  const [trackingError, setTrackingError] = useState('');
  const previewDialog = useRef<HTMLDialogElement>(null);

  const full = server.mode === 'full';
  const broadcastsReady = server.broadcastsReady === true;
  const authorized = server.broadcastsAuthorized === true;
  const setupMissing = server.broadcastMissing || ['Broadcasts server configuration'];
  const eligible = useMemo(() => contacts.filter(contact => !contact.issue), [contacts]);
  const held = contacts.length - eligible.length;
  const heldReasons = useMemo(() => {
    const counts = new Map<string, number>();
    for (const contact of contacts) if (contact.issue) counts.set(contact.issue, (counts.get(contact.issue) || 0) + 1);
    return [...counts.entries()];
  }, [contacts]);
  const activeBody = format === 'html' ? htmlBody : body;
  const storedBody = format === 'html' ? encodeHtmlBody(activeBody) : activeBody;
  const template = `${subject}\n${storedBody}`;
  const tooMany = eligible.length > MAX_CAMPAIGN_CONTACTS;
  const placeholdersUsed = useMemo(() => placeholders(template), [template]);
  const unknown = useMemo(() => placeholdersUsed.filter(key => !contacts.some(contact => Object.keys(contact.fields).some(field => field.trim().toLowerCase().replace(/\s+/g, ' ') === key))), [contacts, placeholdersUsed]);
  const missingByRow = useMemo(() => eligible.filter(contact => missing(template, contact.fields).length), [eligible, template]);
  const sample = eligible[0] || contacts[0];
  const preview = useMemo(() => subject.trim() && activeBody.trim() ? render(subject, storedBody, sample?.fields || SAMPLE_FIELDS) : null, [sample, subject, storedBody, activeBody]);
  const previewTo = sample?.email || SAMPLE_FIELDS.Email;
  const postalAddress = server.postalAddress?.trim() || '[Postal address configured by administrator]';
  const previewHtml = useMemo(() => sanitizePreviewHtml(preview?.html.replace(/<\/div>$/, `<hr><p style="font-size:12px;color:#475569">You are receiving this marketing email because you opted in.<br><span style="color:#17692f;text-decoration:underline">Unsubscribe</span><br>${escapeHtml(postalAddress)}</p></div>`) || ''), [preview?.html, postalAddress]);
  const previewDocument = useMemo(() => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"></head><body style="margin:0;padding:18px;font-family:Arial,sans-serif;background:#fff;color:#1c2530">${previewHtml}</body></html>`, [previewHtml]);

  const refreshList = useCallback(async () => {
    if (!full || !authorized) return;
    try {
      const next = await rpc<Campaign[]>('mail_studio_summaries', { p_app: 'broadcasts' });
      setCampaigns(next);
      setListError('');
      setCampaignId(id => id || next.find(c => c.status === 'running' || c.status === 'paused')?.id || next[0]?.id || '');
    } catch (e) { setListError((e as Error).message); }
  }, [full, authorized]);

  useEffect(() => { void refreshList(); }, [refreshList]);
  const refreshTracking = useCallback(async () => {
    if (!full || !authorized) return;
    try {
      const status = await call<Pick<Server, 'webhook' | 'lastEvent'>>({ action: 'status' });
      setTracking({ webhook: status.webhook, lastEvent: status.lastEvent || null });
      setTrackingError('');
    } catch (e) { setTrackingError((e as Error).message); }
  }, [full, authorized]);
  useEffect(() => {
    setTracking({ webhook: server.webhook, lastEvent: server.lastEvent || null });
  }, [server.webhook, server.lastEvent]);
  useEffect(() => {
    const dialog = previewDialog.current;
    if (!dialog) return;
    if (previewOpen && !dialog.open) dialog.showModal();
    else if (!previewOpen && dialog.open) dialog.close();
  }, [previewOpen]);
  useEffect(() => {
    if (view !== 'history') return;
    void refreshTracking();
    const timer = window.setInterval(() => { void refreshTracking(); }, 15000);
    return () => window.clearInterval(timer);
  }, [view, refreshTracking]);
  useEffect(() => {
    if (!working) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [working]);
  const live = useCampaign('broadcasts', campaignId, view === 'history');
  const sending = full && broadcastsReady && authorized && (live.campaign?.status === 'running' || campaigns.some(c => c.status === 'running'));
  const pumpProblem = usePump(sending, () => {
    void live.refresh();
    if (live.campaign?.status !== 'running') void refreshList();
  });
  useEffect(() => {
    if (live.campaign?.status === 'running' || live.campaign?.status === 'completed') void refreshList();
  }, [live.campaign?.status, refreshList]);

  const importFile = async (file?: File) => {
    if (!file) return;
    setProblem('');
    setCsvError('');
    setContacts([]);
    setFileName(file.name);
    if (file.size > 20 * 1024 * 1024) {
      setCsvError('The audience file cannot be larger than 20 MB.');
      return;
    }
    try {
      const result = /\.(xlsx|xls|xlsb)$/i.test(file.name)
        ? parseBroadcastWorkbook(await file.arrayBuffer())
        : parseBroadcastCsv(await file.text());
      setContacts(result.contacts);
      setCsvError(result.error || '');
      setAttested(false);
      setDraftId('');
    } catch (e) { setCsvError((e as Error).message); }
  };

  const downloadTemplate = () => XLSX.writeFile(createBroadcastTemplate(), 'Mail_Studio_Broadcast_Audience_Template.xlsx');

  const start = async () => {
    if (!full || !broadcastsReady || !authorized || setupMissing.length || !eligible.length || tooMany || !attested || !subject.trim() || !activeBody.trim() || unknown.length || missingByRow.length) return;
    if (!await ask({
      title: draftId ? 'Continue campaign upload?' : 'Send this marketing campaign?',
      body: `${plural(eligible.length, 'opted-in contact')} will receive this message. ${held ? `${held} invalid, duplicate, or unconsented row${held === 1 ? '' : 's'} will not be uploaded.` : ''} Emails that previously unsubscribed will be held by the server.`,
      yes: draftId ? 'Continue upload' : 'Create campaign',
    })) return;

    setWorking(true);
    setProblem('');
    try {
      let id = draftId;
      if (!id) {
        id = await rpc<string>('mail_studio_broadcast_create', {
          p_name: campaignName.trim(),
          p_subject: subject.trim(),
          p_body: storedBody,
          p_expected: eligible.length,
          p_consent_attested: true,
        });
        setDraftId(id);
      }
      for (const part of chunks(eligible, 400)) {
        await rpc('mail_studio_broadcast_add', {
          p_campaign: id,
          p_rows: part.map(contact => ({
            row_no: contact.row,
            email: contact.email,
            name: contact.name,
            fields: used(template, contact.fields),
            consented_at: contact.consentedAt,
          })),
        });
      }
      await rpc('mail_studio_control', { p_campaign: id, p_action: 'start' });
      setCampaignId(id);
      setDraftId('');
      toast('Broadcast campaign queued');
      await refreshList();
      await live.refresh();
    } catch (e) { setProblem((e as Error).message); }
    finally { setWorking(false); }
  };

  const discardDraft = async () => {
    if (!draftId || !await ask({ title: 'Discard this unfinished campaign?', body: 'Saved contacts in this draft will be cancelled. No email has been sent.', yes: 'Discard draft', danger: true })) return;
    setWorking(true);
    try {
      await rpc('mail_studio_control', { p_campaign: draftId, p_action: 'stop' });
      setDraftId('');
      toast('Draft discarded');
      await refreshList();
    } catch (e) { setProblem((e as Error).message); }
    finally { setWorking(false); }
  };

  const control = async (action: string) => {
    if (!campaignId) return;
    if (action === 'stop' && !await ask({
      title: 'Stop this campaign?',
      body: 'Unsent contacts will be cancelled. Emails already sent cannot be recalled.',
      yes: 'Stop campaign',
      danger: true,
    })) return;
    setActing(true);
    setProblem('');
    try {
      await rpc('mail_studio_control', { p_campaign: campaignId, p_action: action });
      await Promise.all([live.refresh(), refreshList()]);
    } catch (e) { setProblem((e as Error).message); }
    finally { setActing(false); }
  };

  const count = (status: Status) => live.campaign?.counts[status] || 0;
  const eligibleForSend = eligible.length > 0 && !unknown.length && !missingByRow.length;
  const canStart = full && broadcastsReady && authorized && !setupMissing.length && eligibleForSend && !tooMany && attested && !!campaignName.trim() && !!subject.trim() && !!activeBody.trim();

  return <div className="m-work">
    <section className="m-card">
      <h2>Broadcasts (Marketing)</h2>
      <p>Import an opted-in audience, write a message, review it, then send. No PDF is required.</p>
      {!full && <p className="m-note warn">{server.note || 'Full Mail Studio database setup is not detected.'} Apply 20261226100000_mail_studio.sql, then 20270102110000_mail_studio_broadcasts.sql in Supabase SQL Editor. Broadcast sending stays disabled until setup is complete.</p>}
      {full && !broadcastsReady && <p className="m-note warn">The core Mail Studio server is present, but the Broadcasts database migration is missing. Apply 20270102110000_mail_studio_broadcasts.sql before marketing sends.</p>}
      {full && broadcastsReady && !authorized && <p className="m-note warn">Broadcasts access isn't enabled for this session. Apply 20270102110100_mail_studio_broadcasts_all_authenticated.sql, then refresh Mail Studio.</p>}
      {full && broadcastsReady && authorized && setupMissing.length > 0 && <p className="m-note warn">Broadcast sending setup is incomplete: {setupMissing.join(', ')}. Configure these before sending.</p>}
      <div className="m-tabs" role="tablist" aria-label="Broadcast workspace">
        <button role="tab" aria-selected={view === 'compose'} className={view === 'compose' ? 'selected' : ''} onClick={() => setView('compose')}><Send size={15} />Compose</button>
        <button role="tab" aria-selected={view === 'history'} className={view === 'history' ? 'selected' : ''} onClick={() => setView('history')}><History size={15} />History &amp; live status</button>
      </div>
    </section>

    {view === 'compose' && <>
      <section className="m-card m-form">
        <div className="m-row between"><div><h2><FileSpreadsheet size={18} /> Audience file</h2><p>Import a CSV or Excel workbook. Consent and address checks apply to both.</p></div>
          <button type="button" className="btn" onClick={downloadTemplate}><Download size={15} />Download Excel template</button></div>
        <p>Required columns: <code>Email</code> and <code>consented_at</code> (ISO date or Excel date). Optional <code>Name</code> and other columns can be used as message fields. Each unique email gets at most one message per campaign; invalid, duplicate, or unconsented rows are held and never uploaded.</p>
        <label>Choose audience CSV or Excel<input type="file" accept=".csv,.txt,.xls,.xlsx,.xlsb,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={working || !!draftId} onChange={e => { void importFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
        {fileName && <p>{fileName} · {plural(contacts.length, 'contact')} · {n(eligible.length)} eligible · {n(held)} held locally</p>}
        {csvError && <p className="m-note bad" role="alert">{csvError}</p>}
        {eligible.length > 0 && <div className="m-stats">
          <div className="m-stat"><span>Eligible with opt-in date</span><b>{n(eligible.length)}</b></div>
          <div className="m-stat"><span>Held locally</span><b>{n(held)}</b></div>
        </div>}
        {held > 0 && <p className="m-note warn">Held locally and not sent: {heldReasons.map(([reason, count]) => `${n(count)} ${reason}`).join('; ')}. Use a unique, opted-in email for each intended recipient.</p>}
      </section>

      <section className="m-card m-form">
        <h2>Message</h2>
        <label>Campaign name<input maxLength={200} disabled={working || !!draftId} value={campaignName} onChange={e => setCampaignName(e.target.value)} /></label>
        <label>Subject<input maxLength={300} disabled={working || !!draftId} value={subject} onChange={e => setSubject(e.target.value)} /></label>
        <p>One campaign template is sent to every eligible contact. Campaigns support up to {n(MAX_CAMPAIGN_CONTACTS)} eligible contacts, uploaded in 400-contact batches. Use CSV columns such as <code>{'{{Name}}'}</code> when you want recipient-specific text.</p>
        <div className="m-broadcast-editor">
          <div className="m-form">
            <div className="m-tabs m-format-tabs" role="tablist" aria-label="Email editor mode">
              <button type="button" role="tab" aria-selected={format === 'text'} className={format === 'text' ? 'selected' : ''} disabled={working || !!draftId} onClick={() => setFormat('text')}>Text</button>
              <button type="button" role="tab" aria-selected={format === 'html'} className={format === 'html' ? 'selected' : ''} disabled={working || !!draftId} onClick={() => { if (!htmlBody) setHtmlBody('<p>Write your company message here.</p>'); setFormat('html'); }}>HTML code</button>
            </div>
            <label>{format === 'html' ? 'HTML email source' : 'Message'}<textarea
              className={format === 'html' ? 'm-html-code' : ''}
              rows={format === 'html' ? 18 : 14}
              maxLength={format === 'html' ? HTML_BODY_LIMIT : 20000}
              disabled={working || !!draftId}
              value={activeBody}
              onChange={e => format === 'html' ? setHtmlBody(e.target.value) : setBody(e.target.value)}
              placeholder={format === 'html' ? '<p>Hello {{Name}},</p>' : 'Write the marketing message. Use {{Name}} or another CSV column for personalization.'}
            /></label>
            <small>{activeBody.length.toLocaleString()} / {(format === 'html' ? HTML_BODY_LIMIT : 20000).toLocaleString()} characters{format === 'html' ? ' · Unsafe markup and links are removed before sending.' : ''}</small>
          </div>
          <section className="m-live-preview" aria-label="Live email preview">
            <div className="m-row between"><h3>Live preview</h3><span className="m-tag">{format === 'html' ? 'HTML' : 'Text'}</span></div>
            {preview ? <>
              <div className="m-preview-meta"><p><b>From</b>{server.sender || 'Mail Studio sender'}</p><p><b>To</b>{previewTo}</p><p><b>Subject</b>{preview.subject || 'No subject'}</p></div>
              <iframe title="Live email preview" sandbox="" referrerPolicy="no-referrer" srcDoc={previewDocument} />
            </> : <p className="m-preview-empty">Add a subject and message to see the email as recipients will receive it.</p>}
          </section>
        </div>
        {unknown.length > 0 && <p className="m-note bad" role="alert">Unknown CSV field(s): {unknown.join(', ')}.</p>}
        {missingByRow.length > 0 && <p className="m-note bad" role="alert">The message has blank fields for {n(missingByRow.length)} eligible contact(s). Fill those CSV cells or remove the placeholder.</p>}
        {tooMany && <p className="m-note bad" role="alert">A campaign can contain at most {n(MAX_CAMPAIGN_CONTACTS)} eligible contacts. Split this audience into multiple campaigns.</p>}
        <div className="m-row">
          <button type="button" className="btn" disabled={!preview} onClick={() => setPreviewOpen(true)}><Eye size={15} />Open large preview</button>
          {preview && <small>Preview recipient: {previewTo}</small>}
        </div>
      </section>

      <section className="m-card m-form">
        <label className="m-check"><input type="checkbox" checked={attested} disabled={working || !!draftId} onChange={e => setAttested(e.target.checked)} /><span>I confirm these contacts opted in to receive marketing emails and the CSV records their opt-in dates.<small>Previously unsubscribed addresses are suppressed by the server. Do not import purchased or scraped lists.</small></span></label>
        {problem && <p className="m-note bad" role="alert">{problem}</p>}
        {pumpProblem && <p className="m-note warn" role="alert">Sending is waiting and will retry: {pumpProblem}</p>}
        <div className="m-row">
          <button className="btn primary big" disabled={working || !canStart} onClick={() => void start()}><Send size={16} />{working ? 'Saving campaign…' : draftId ? 'Continue upload' : `Send to ${n(eligible.length)} opted-in contacts`}</button>
          {draftId && <button className="btn danger" disabled={working} onClick={() => void discardDraft()}><Square size={14} />Discard draft</button>}
        </div>
      </section>
    </>}

    {view === 'history' && <>
      <section className="m-card">
        <div className="m-row between"><div><h2>Broadcast history &amp; live delivery status</h2><p>Resend webhook events update campaign statuses; this view refreshes automatically while open.</p></div>
          <button className="btn" disabled={!full || !authorized || working} onClick={() => void Promise.all([refreshList(), refreshTracking()])}><RefreshCw size={15} />Refresh</button></div>
        <div className="m-row m-webhook-status">
          <span className={`m-tag ${tracking.webhook ? 'good' : 'warn'}`}>{tracking.webhook ? 'Webhook secret configured' : 'Webhook not configured'}</span>
          <span>Last provider event: {tracking.lastEvent ? new Date(tracking.lastEvent).toLocaleString() : 'No event received yet'}</span>
        </div>
        {!tracking.webhook && <p className="m-note warn">Delivered, bounced, and complaint statuses need the Resend webhook configured. Sent status still refreshes from the campaign queue.</p>}
        {trackingError && <p className="m-note bad" role="alert">Could not refresh webhook status: {trackingError}</p>}
        {listError && <p className="m-note bad" role="alert">{listError}</p>}
        {campaigns.length === 0 ? <p>No Broadcasts campaigns yet.</p> : <ul className="m-history">{campaigns.map(campaign => (
          <li className="m-card" key={campaign.id}>
            <div><h3>{campaign.name} <span className="m-tag">{campaign.status}</span></h3><p>{new Date(campaign.created_at).toLocaleString()} · {n(campaign.expected)} contacts</p></div>
            <button className="btn" aria-pressed={campaignId === campaign.id} onClick={() => setCampaignId(campaign.id)}>{campaignId === campaign.id ? 'Selected report' : 'Open live report'}</button>
          </li>
        ))}</ul>}
      </section>
      {campaignId && <BroadcastReport campaign={live.campaign} rows={live.rows} loading={!live.campaign && !live.error} error={live.error} tracked={tracking.webhook} acting={acting} onControl={control} />}
    </>}

    <dialog ref={previewDialog} className="m-dialog m-preview-dialog" aria-labelledby="broadcast-preview-title" onClose={() => setPreviewOpen(false)}>
      <div className="m-row between"><h2 id="broadcast-preview-title">Email preview</h2><button type="button" className="btn quiet icon" aria-label="Close preview" onClick={() => setPreviewOpen(false)}><X size={18} /></button></div>
      {preview && <article className="m-preview">
        <div className="m-preview-meta"><p><b>From</b>{server.sender || 'Mail Studio sender'}</p><p><b>To</b>{previewTo}</p><p><b>Subject</b>{preview.subject || 'No subject'}</p></div>
        <iframe title="Email preview" sandbox="" referrerPolicy="no-referrer" srcDoc={previewDocument} />
      </article>}
      <p className="m-preview-note">The unsubscribe link is personalized for each recipient when sent. Postal-address footer shown here: {postalAddress}</p>
    </dialog>
  </div>;
}

function BroadcastReport({ campaign, rows, loading, error, tracked, acting, onControl }: {
  campaign: Campaign | null; rows: Row[]; loading: boolean; error: string; tracked: boolean; acting: boolean; onControl: (action: string) => void;
}) {
  if (loading) return <section className="m-card m-progress" role="status"><span>Loading Broadcast report</span><progress /></section>;
  if (error) return <p className="m-note bad" role="alert">{error}</p>;
  if (!campaign) return null;
  const value = (status: Status) => campaign.counts[status] || 0;
  return <section className="m-card">
    <div className="m-row between"><div><h2>{campaign.name}</h2><p>{campaign.status} · {n(campaign.expected)} opted-in contacts{tracked ? ' · delivery tracking on' : ' · delivery tracking off'}</p></div>
      <div className="m-row">
        {campaign.status === 'running' && <button className="btn" disabled={acting} onClick={() => onControl('pause')}>Pause</button>}
        {campaign.status === 'paused' && <button className="btn primary" disabled={acting} onClick={() => onControl('resume')}>Resume</button>}
        {value('failed') > 0 && campaign.status !== 'stopped' && <button className="btn" disabled={acting} onClick={() => onControl('retry_failed')}>Retry failed</button>}
        {['running', 'paused', 'preparing'].includes(campaign.status) && <button className="btn danger" disabled={acting} onClick={() => onControl('stop')}><Square size={14} />Stop</button>}
      </div>
    </div>
    {campaign.pause_reason && <p className="m-note warn">{campaign.pause_reason}</p>}
    <div className="m-stats">
      <div className="m-stat"><span>Accepted by provider</span><b>{n(value('sent') + value('delivered') + value('delayed') + value('bounced') + value('complained'))}</b></div>
      <div className="m-stat"><span>Delivered</span><b>{tracked ? n(value('delivered')) : '—'}</b></div>
      <div className="m-stat"><span>Bounced / complained</span><b>{n(value('bounced') + value('complained'))}</b></div>
      <div className="m-stat"><span>Waiting</span><b>{n(value('queued') + value('sending'))}</b></div>
      <div className="m-stat"><span>Held / cancelled</span><b>{n(value('held') + value('cancelled'))}</b></div>
      <div className="m-stat"><span>Failed / unconfirmed</span><b>{n(value('failed') + value('unknown'))}</b></div>
    </div>
    {rows.length > 0 && <div className="m-scroll"><table><thead><tr><th>Email</th><th>Name</th><th>Status</th><th>Details</th><th>Sent</th></tr></thead><tbody>{rows.map(row => (
      <tr key={row.id}><td>{row.email}</td><td>{row.student_name}</td><td>{STATUS[row.status]}</td><td>{row.detail || '—'}</td><td>{row.sent_at ? new Date(row.sent_at).toLocaleString() : '—'}</td></tr>
    ))}</tbody></table></div>}
  </section>;
}
