// Sending through the original functions, used until the tracked server is installed.
// They use their own fixed message and report only whether the provider accepted each letter.
import { supabase } from './supabase';
import { getSendRequest, type MailApp } from './apps';
import { mapLimit } from './bulk-engine';
import { chunks, upload, type Row, type Status } from './server';
import type { Checked } from './validate';

export async function sendBasic(app: MailApp, rows: Checked[], files: Map<string, File>, update: (rows: Row[]) => void, stage: (text: string) => void) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Sign in before sending.');
  const query = supabase.from(app.operatorApp ? 'distribution_mail_operators' : 'enrollment_mail_operators').select('user_id').eq('user_id', session.user.id);
  const { data: operator, error: denied } = await (app.operatorApp ? query.eq('app', app.operatorApp) : query).maybeSingle();
  if (denied || !operator) throw new Error('Your staff account is not authorized for this application.');
  const campaign = crypto.randomUUID(), folder = `${session.user.id}/${campaign}`;
  const state = new Map<number, Row>(rows.map(r => [r.row, { id: r.row, row_no: r.row, identifier: r.enrollmentNo, student_name: r.name, email: r.email, file_name: r.document, status: r.status === 'matched' ? 'queued' : 'held', detail: r.error || null, provider_id: null, sent_at: null, delivered_at: null, updated_at: new Date().toISOString() }]));
  const set = (items: Checked[], status: Status, detail: string | null = null) => { for (const r of items) state.set(r.row, { ...state.get(r.row)!, status, detail, updated_at: new Date().toISOString() }); };
  const publish = () => update([...state.values()]);
  publish();
  const ready = rows.filter(r => r.status === 'matched'), paths = new Map<number, string>();
  try {
    for (const part of chunks(ready, 100)) {
      stage(`Uploading PDFs · ${paths.size.toLocaleString()} of ${ready.length.toLocaleString()}. Nothing is emailed until all are uploaded.`);
      await mapLimit(part, 4, async r => { paths.set(r.row, await upload(app, folder, r, files.get(r.document))); });
    }
  } catch (e) { set(ready, 'cancelled', 'Not sent: the upload did not finish'); publish(); throw new Error(`${(e as Error).message} No email was sent.`); }
  const batches = chunks(ready, 8);
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i], rest = batches.slice(i + 1).flat();
    stage('Sending. Keep this window open.');
    const request = getSendRequest(app.id, campaign, batch.map(r => ({ enrollment_no: r.enrollmentNo, student_name: r.name, email: r.email, document_path: paths.get(r.row), attachment_sha256: r.sha256 })));
    const { data, error } = await supabase.functions.invoke(request.endpoint, { body: request.body });
    const response = data as { results?: { enrollment_no?: unknown; status?: unknown; provider_message_id?: unknown; error?: unknown }[]; error?: string; halt?: boolean } | null;
    if (error || !Array.isArray(response?.results)) {
      set(batch, 'unknown', 'The server did not confirm this batch; it may have been sent'); set(rest, 'cancelled', 'Not sent: an earlier batch was not confirmed'); publish();
      throw new Error(`Sending stopped because the server did not confirm a batch${error?.message || response?.error ? `: ${error?.message || response?.error}` : ''}. Check the unconfirmed letters before sending again.`);
    }
    for (const r of batch) {
      const result = response.results.find(x => x?.enrollment_no === r.enrollmentNo);
      const status: Status = result?.status === 'sent' ? 'sent' : result?.status === 'failed' ? 'failed' : 'unknown', now = new Date().toISOString();
      state.set(r.row, { ...state.get(r.row)!, status, detail: typeof result?.error === 'string' ? result.error : status === 'unknown' ? 'No clear answer; it may have been sent' : null, provider_id: typeof result?.provider_message_id === 'string' ? result.provider_message_id : null, sent_at: status === 'sent' ? now : null, updated_at: now });
    }
    if (response.halt) { set(rest, 'cancelled', 'Not sent: the mail server stopped the batch'); publish(); throw new Error('The mail server stopped sending because of an account or limit problem.'); }
    publish();
  }
}
