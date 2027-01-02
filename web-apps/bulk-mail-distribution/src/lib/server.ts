import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import type { MailApp } from './apps';
import { indexPdfFilename, mapLimit, sha256Hex, sleep } from './bulk-engine';
import type { Checked } from './validate';
import { used } from '../../../../supabase/functions/_shared/mail-template';

export type Status = 'held' | 'queued' | 'sending' | 'sent' | 'delayed' | 'delivered' | 'bounced' | 'complained' | 'failed' | 'unknown' | 'cancelled';
export interface Row { id: number; row_no: number; identifier: string; student_name: string; email: string; file_name: string; status: Status; detail: string | null; provider_id: string | null; sent_at: string | null; delivered_at: string | null; updated_at: string }
export interface Campaign { id: string; name: string; subject: string; body: string; status: 'preparing' | 'running' | 'paused' | 'stopped' | 'completed'; pause_reason: string | null; expected: number; created_at: string; started_at: string | null; finished_at: string | null; counts: Partial<Record<Status, number>> }
export interface Server { mode: 'checking' | 'full' | 'basic'; note?: string; missing: string[]; broadcastMissing?: string[]; broadcastsReady?: boolean; broadcastsAuthorized?: boolean; webhook: boolean; schedule: boolean; lastEvent?: string | null; sender?: string; postalAddress?: string }

export const chunks = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));
export async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('mail-studio', { body });
  if (error) {
    const response = (error as { context?: unknown }).context;
    const detail = response instanceof Response ? (await response.json().catch(() => null))?.error : null;
    throw new Error(detail || error.message);
  }
  return data as T;
}

/** Works out what the connected project supports. "Basic" means only the original send functions exist. */
export async function connect(): Promise<Server> {
  const basic = { mode: 'basic' as const, missing: [], webhook: false, schedule: false };
  const { error } = await supabase.from('mail_studio_campaigns').select('id').limit(1);
  if (error) {
    const schemaMissing = /schema cache|does not exist|PGRST205/i.test(`${error.code} ${error.message}`);
    return { ...basic, note: schemaMissing ? 'Mail Studio database migrations are not installed.' : error.message };
  }
  try {
    const status = await call<Omit<Server, 'mode'> | null>({ action: 'status' });
    if (!Array.isArray(status?.missing)) throw new Error('unexpected answer');
    return { ...status, mode: 'full' };
  }
  catch (e) { return { ...basic, note: `Tracking is installed but its server did not answer: ${(e as Error).message}` }; }
}

export async function lookups(app: MailApp, rows: { enrollmentNo: string; email: string }[]) {
  const suppressed = new Map<string, string>(), already = new Map<string, string | null>(), dead = new Set<string>();
  const emails = [...new Set(rows.map(r => r.email.trim().toLowerCase()).filter(Boolean))], ids = [...new Set(rows.map(r => r.enrollmentNo.trim().toUpperCase()).filter(Boolean))];
  const domains = [...new Set(emails.map(e => e.split('@')[1]).filter(d => /^[a-z0-9.-]{3,253}$/.test(d || '')))];
  let unverified = 0;
  await Promise.all([
    mapLimit(chunks(emails, 900), 3, async part => { for (const r of await rpc<{ email: string; reason: string }[]>('mail_studio_suppressed', { p_emails: part })) suppressed.set(r.email, r.reason); }),
    mapLimit(chunks(ids, 900), 3, async part => { for (const r of await rpc<{ identifier: string; sent_at: string | null }[]>('mail_studio_already', { p_app: app.id, p_identifiers: part })) already.set(r.identifier, r.sent_at); }),
    mapLimit(chunks(domains, 50), 2, async part => { const { domains: found } = await call<{ domains: Record<string, string> }>({ action: 'domains', domains: part }); for (const d of part) { if (found[d] === 'dead') dead.add(d); else if (found[d] !== 'ok') unverified++; } }),
  ]);
  return { suppressed, already, dead, unverified };
}

/** Uploads one PDF. A repeat after a lost answer is accepted only when the stored bytes are identical. */
export async function upload(app: MailApp, folder: string, row: Checked, file: File | undefined): Promise<string> {
  if (!file || !row.sha256 || indexPdfFilename(file.name, file.size, app.id).enrollmentNo !== row.enrollmentNo) throw new Error(`The PDF for ${row.enrollmentNo} is no longer available.`);
  if (await file.slice(0, 5).text() !== '%PDF-') throw new Error(`${file.name} is not a valid PDF.`);
  const path = `${folder}/${row.enrollmentNo}.pdf`;
  let failure = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(500 * 2 ** attempt);
    try {
      const { error } = await supabase.storage.from(app.bucket).upload(path, file, { upsert: false, contentType: 'application/pdf' });
      if (!error) return path;
      failure = error.message;
      if (String((error as { statusCode?: string }).statusCode) === '409' || /already exists|duplicate/i.test(failure)) {
        const { data } = await supabase.storage.from(app.bucket).download(path);
        if (data && await sha256Hex(await data.arrayBuffer()) === row.sha256) return path;
        failure = 'an earlier upload could not be verified';
      }
    } catch (e) { failure = (e as Error).message; }
  }
  throw new Error(`Upload failed for ${row.enrollmentNo}: ${failure}.`);
}

export interface Draft { id?: string; saved: Set<number> }
/** Saves every row and PDF, then starts. Call it again with the same draft to continue after a failure. */
export async function launch(app: MailApp, draft: Draft, rows: Checked[], files: Map<string, File>, message: { name: string; subject: string; body: string }, progress: (done: number) => void) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Sign in before sending.');
  draft.id ??= await rpc<string>('mail_studio_create', { p_app: app.id, p_name: message.name, p_subject: message.subject, p_body: message.body, p_expected: rows.length });
  const id = draft.id, folder = `${session.user.id}/${id}`, template = `${message.subject}\n${message.body}`;
  const save = async (part: Checked[], paths: string[] = []) => {
    await rpc('mail_studio_add', { p_campaign: id, p_rows: part.map((r, i) => ({ row_no: r.row, identifier: r.enrollmentNo, student_name: r.name, email: r.email.toLowerCase(), file_name: r.document, ...(r.status === 'matched' ? { document_path: paths[i], sha256: r.sha256, size_bytes: files.get(r.document)?.size || 0, fields: used(template, r.values) } : { held: true, detail: r.error }) })) });
    for (const r of part) draft.saved.add(r.row);
    progress(draft.saved.size);
  };
  const waiting = rows.filter(r => !draft.saved.has(r.row));
  for (const part of chunks(waiting.filter(r => r.status !== 'matched'), 400)) await save(part);
  for (const part of chunks(waiting.filter(r => r.status === 'matched'), 100)) await save(part, await mapLimit(part, 6, r => upload(app, folder, r, files.get(r.document))));
  await rpc('mail_studio_control', { p_campaign: id, p_action: 'start' });
  return id;
}

const COLUMNS = 'id,row_no,identifier,student_name,email,file_name,status,detail,provider_id,sent_at,delivered_at,updated_at';
/** Live view of one campaign: totals and changed rows every few seconds. */
export function useCampaign(appId: string, id: string, visible: boolean) {
  const [campaign, setCampaign] = useState<Campaign | null>(null), [rows, setRows] = useState<Row[]>([]), [error, setError] = useState(''), [seen, setSeen] = useState(0);
  const store = useRef({ id: '', rows: new Map<number, Row>(), cursor: '', loaded: false, busy: false });
  const refresh = useCallback(async () => {
    const s = store.current;
    if (!id || s.busy) return;
    s.busy = true;
    try {
      const [summary] = await rpc<Campaign[]>('mail_studio_summaries', { p_app: appId, p_campaign: id });
      if (!summary) throw new Error('This campaign is no longer available.');
      // Look back a little: rows saved at the same moment can become visible slightly out of order.
      const since = s.cursor ? new Date(Date.parse(s.cursor) - 15000).toISOString() : '';
      const fresh: Row[] = [];
      for (let last = 0; ;) {
        let query = supabase.from('mail_studio_recipients').select(COLUMNS).eq('campaign_id', id).gt('id', last).order('id').limit(1000);
        if (since) query = query.gte('updated_at', since);
        const { data, error: failed } = await query;
        if (failed) throw new Error(failed.message);
        const page = data as unknown as Row[]; fresh.push(...page);
        if (page.length < 1000) break;
        last = page[page.length - 1].id;
      }
      if (store.current !== s) return;
      let changed = false;
      for (const r of fresh) { if (s.rows.get(r.id)?.updated_at !== r.updated_at) { s.rows.set(r.id, r); changed = true; } if (r.updated_at > s.cursor) s.cursor = r.updated_at; }
      setCampaign(summary); setError(''); setSeen(Date.now());
      if (changed || !s.loaded) setRows([...s.rows.values()].sort((a, b) => a.row_no - b.row_no));
      s.loaded = true;
    } catch (e) { if (store.current === s) setError((e as Error).message); }
    finally { s.busy = false; }
  }, [appId, id]);
  useEffect(() => { store.current = { id, rows: new Map(), cursor: '', loaded: false, busy: false }; setCampaign(null); setRows([]); setError(''); void refresh(); }, [id, refresh]);
  // Delivery results keep arriving after the last letter goes out.
  const recent = !!campaign && (campaign.status === 'running' || Object.keys(campaign.counts).some(k => k === 'sent' || k === 'delayed' || k === 'sending'));
  useEffect(() => {
    if (!id || !visible) return;
    const timer = window.setInterval(refresh, campaign?.status === 'running' ? 3000 : recent ? 6000 : 30000);
    return () => window.clearInterval(timer);
  }, [id, visible, campaign?.status, recent, refresh]);
  return { campaign, rows, error, refresh, seen };
}

/** Keeps the server sending while this window is open. The server allows one sender at a time. */
export function usePump(active: boolean, after: () => void) {
  const [problem, setProblem] = useState('');
  const latest = useRef(after); latest.current = after;
  useEffect(() => {
    if (!active) { setProblem(''); return; }
    let live = true;
    void (async () => {
      while (live) {
        let wait = 200;
        try { const r = await call<{ busy?: boolean; claimed?: number; remaining?: number }>({ action: 'pump' }); setProblem(''); if (r.busy) wait = 4000; else if (!r.claimed) wait = 5000; }
        catch (e) { if (live) setProblem((e as Error).message); wait = 15000; }
        if (live) latest.current();
        await sleep(wait);
      }
    })();
    return () => { live = false; };
  }, [active]);
  return problem;
}
