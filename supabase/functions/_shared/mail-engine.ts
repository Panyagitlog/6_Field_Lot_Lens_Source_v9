// Sends queued letters at a steady rate. Every outside call is passed in, so tests can run it without a network.
import { render, type Fields } from './mail-template.ts';

export interface Letter { id: number; round: number; identifier: string; student_name: string; email: string; fields: Fields; document_path: string; sha256: string; size_bytes: number; app_type: string; subject: string; body: string }
export type Outcome =
  | { outcome: 'sent'; provider: string }
  | { outcome: 'failed' | 'unknown'; detail: string }
  | { outcome: 'retry' | 'defer'; detail: string; wait: number; ambiguous?: boolean; halt?: string; haltCampaign?: boolean; slow?: boolean };
export interface Engine {
  claim(limit: number): Promise<Letter[]>;
  finish(letter: Letter, result: Outcome): Promise<void>;
  halt(reason: string): Promise<void>;
  haltCampaign?(letter: Letter, reason: string): Promise<void>;
  /** Null when the file is gone; throws when storage is temporarily unavailable. */
  pdf(letter: Letter): Promise<{ base64: string; sha256: string } | null>;
  canSendMarketing?(letter: Letter): Promise<boolean>;
  unsubscribeUrl?(letter: Letter): string | Promise<string>;
  sanitizeMarketingHtml(html: string): string;
  postalAddress?: string;
  post(body: unknown, idempotencyKey: string): Promise<{ status: number; body: { id?: string; name?: string; message?: string }; retryAfter?: number }>;
  from: string;
  now(): number;
  sleep(ms: number): Promise<void>;
}

export function classify(r: { status: number; body: { id?: string; name?: string; message?: string }; retryAfter?: number }): Outcome {
  const name = r.body?.name || '', detail = r.body?.message || `Mail provider answered ${r.status}`;
  if (r.status >= 200 && r.status < 300) return r.body?.id ? { outcome: 'sent', provider: r.body.id } : { outcome: 'retry', detail: 'No message ID returned', wait: 30, ambiguous: true };
  if (/quota_exceeded/.test(name)) return { outcome: 'defer', detail, wait: 0, halt: name.startsWith('daily') ? 'The mail account reached its daily limit. Resume tomorrow or upgrade the plan.' : 'The mail account reached its monthly limit. Upgrade the plan, then resume.' };
  if (r.status === 429) return { outcome: 'defer', detail, wait: Math.min(60, Math.max(1, r.retryAfter || 1)), slow: true };
  if (r.status === 401 || r.status === 403) return { outcome: 'defer', detail, wait: 0, halt: `The mail account refused to send: ${detail}` };
  if (r.status === 409 && name === 'invalid_idempotent_request') return { outcome: 'unknown', detail: 'An earlier attempt was already submitted; check it with the mail provider' };
  if (r.status === 409 || r.status === 408) return { outcome: 'retry', detail, wait: 20, ambiguous: true };
  if (r.status >= 500) return { outcome: 'retry', detail, wait: 30, ambiguous: true };
  return { outcome: 'failed', detail };
}

export async function sendOne(e: Engine, l: Letter): Promise<Outcome> {
  const message = render(l.subject, l.body, l.fields);
  let body: Record<string, unknown>;
  if (l.app_type === 'broadcasts') {
    if (!e.canSendMarketing || !e.unsubscribeUrl || !e.postalAddress?.trim()) {
      return { outcome: 'defer', detail: 'Broadcast sending needs unsubscribe and postal-address settings.', wait: 0, halt: 'Broadcast sending is missing required unsubscribe or postal-address settings.', haltCampaign: true };
    }
    try {
      if (!await e.canSendMarketing(l)) return { outcome: 'failed', detail: 'The address is unsubscribed or no longer eligible.' };
    } catch {
      return { outcome: 'retry', detail: 'The address eligibility could not be checked', wait: 20 };
    }
    let unsubscribe: string;
    try { unsubscribe = await e.unsubscribeUrl(l); }
    catch { return { outcome: 'defer', detail: 'The unsubscribe link could not be created.', wait: 0, halt: 'Broadcast unsubscribe-link setup failed.', haltCampaign: true }; }
    const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const link = escapeHtml(unsubscribe), address = escapeHtml(e.postalAddress);
    let safeHtml: string;
    try { safeHtml = e.sanitizeMarketingHtml(message.html); }
    catch { return { outcome: 'defer', detail: 'The marketing template could not be sanitized.', wait: 0, halt: 'The marketing template sanitizer failed.', haltCampaign: true }; }
    body = {
      from: e.from,
      to: [l.email],
      ...message,
      html: safeHtml.replace(/<\/div>$/, `<hr><p style="font-size:12px;color:#475569">You are receiving this marketing email because you opted in.<br><a href="${link}">Unsubscribe</a><br>${address}</p></div>`),
      text: `${message.text}\n\nYou are receiving this marketing email because you opted in.\nUnsubscribe: ${unsubscribe}\n${e.postalAddress}`,
      headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    };
  } else {
    let file;
    try { file = await e.pdf(l); } catch { return { outcome: 'retry', detail: 'The PDF could not be read from storage', wait: 20 }; }
    if (!file) return { outcome: 'failed', detail: 'The PDF is no longer in storage' };
    if (file.sha256 !== l.sha256) return { outcome: 'failed', detail: 'The stored PDF is not the file that was validated' };
    body = {
      from: e.from, to: [l.email], ...message,
      attachments: [{ filename: `${l.identifier}.pdf`, content: file.base64 }],
    };
  }
  try {
    return classify(await e.post({
      ...body,
      tags: [{ name: 'ms_recipient', value: String(l.id) }, { name: 'ms_round', value: String(l.round) }],
    }, `mail-studio-${l.id}-${l.round}`));
  } catch { return { outcome: 'retry', detail: 'The mail provider did not answer in time', wait: 30, ambiguous: true }; }
}

const MAX_BYTES = 20 * 1024 * 1024;
export async function pump(e: Engine, { rate = 6, max = 60, parallel = 6, budget = 25000 } = {}) {
  const queue = await e.claim(max), gap = 1000 / rate, end = e.now() + budget;
  const running = new Set<Promise<void>>();
  let bytes = 0, sent = 0, next = e.now(), stop = false, failure: unknown;
  for (const letter of queue) {
    while (running.size && (running.size >= parallel || bytes + letter.size_bytes > MAX_BYTES)) await Promise.race(running);
    if (next > e.now()) await e.sleep(next - e.now());
    // Letters claimed but not attempted go straight back to the queue.
    if (stop || e.now() > end) { await e.finish(letter, { outcome: 'defer', detail: '', wait: 0 }); continue; }
    next = Math.max(next + gap, e.now());
    bytes += letter.size_bytes;
    const job: Promise<void> = (async () => {
      const result = await sendOne(e, letter);
      if ('halt' in result && result.halt && !stop) {
        stop = true;
        if ('haltCampaign' in result && result.haltCampaign && e.haltCampaign) await e.haltCampaign(letter, result.halt);
        else await e.halt(result.halt);
      }
      if ('slow' in result && result.slow) next = Math.max(next, e.now() + result.wait * 1000);
      await e.finish(letter, result);
      if (result.outcome === 'sent') sent++;
    })().catch((error) => { failure = error; stop = true; }).finally(() => { bytes -= letter.size_bytes; running.delete(job); });
    running.add(job);
  }
  await Promise.all(running);
  if (failure) throw failure;
  return { claimed: queue.length, sent };
}
